'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bodyDims } from '@/lib/body/anthropometry';
import { MOVE_MS } from '@/lib/body/motion';
import { motionFrame, type Frame } from '@/lib/body/poseFrame';
export { motionFrame, type Frame, type Motion } from '@/lib/body/poseFrame';
import type { Beta, Limb, Pose, RouteFile, Step, Vec } from '@/lib/types';
import { LIMBS } from '@/lib/types';

// Entry ends at 0, the same pose as steps[0]. A shorter entry waits on
// the mat in side-by-side playback, so first hand moves stay in sync.
export function firstStep(beta: Beta | null) {
  return beta?.entry[0].index ?? 0;
}

export function playbackStep(beta: Beta, index: number) {
  return index <= 0 ? beta.entry[Math.max(0, index - firstStep(beta))]
    : beta.steps[Math.min(index, beta.steps.length - 1)];
}

export function playbackSteps(beta: Beta) {
  return [...beta.entry, ...beta.steps.slice(1)];
}

// Consecutive footholds already have a complete weight transfer between them.
export function adjacentFootsteps(beta: Beta | null, step: number) {
  return !!beta && step + 1 < beta.steps.length && playbackStep(beta, step).movingLimb?.[1] === 'F'
    && playbackStep(beta, step + 1).movingLimb?.[1] === 'F';
}

export function poseEnds(route: RouteFile, pose: Pose): Record<Limb, Vec> {
  const get = (id: string) => route.holds.find((h) => h.id === id)!;
  return {
    LH: get(pose.holds.LH).handPoint,
    RH: get(pose.holds.RH).handPoint,
    LF: typeof pose.holds.LF === 'string' ? get(pose.holds.LF).footPoint : pose.holds.LF,
    RF: typeof pose.holds.RF === 'string' ? get(pose.holds.RF).footPoint : pose.holds.RF,
  };
}

export function frameAt(route: RouteFile, beta: Beta, step: number, t: number): Frame {
  const st = playbackStep(beta, step);
  const motion = { step: st, t, d: bodyDims(beta.heightCm, beta.ape), mobility: beta.metrics.mobNeed,
    before: poseEnds(route, st.before), after: poseEnds(route, st.after) };
  const frame = motionFrame(motion, t);
  return st.movingLimb && t > 0 && t < 1 ? { ...frame, motion } : frame;
}

export function usePlayback(route: RouteFile | null, beta: Beta | null, opts: { loop?: number[] } = {}) {
  const first = firstStep(beta);
  const [step, setStep] = useState(first);
  const [t, setT] = useState(1);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const count = beta?.steps.length ?? 0;
  const loopSteps = opts.loop;

  const stopAnim = () => {
    cancelAnimationFrame(raf.current);
    if (timer.current) clearTimeout(timer.current);
  };

  const animateTo = useCallback((i: number, onDone?: () => void) => {
    stopAnim();
    setStep(i);
    setT(0);
    const t0 = performance.now();
    const dur = MOVE_MS;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      setT(k);
      if (k < 1) raf.current = requestAnimationFrame(tick);
      else onDone?.();
    };
    raf.current = requestAnimationFrame(tick);
  }, []);

  // reset when the beta changes
  useEffect(() => {
    stopAnim();
    setStep(first);
    setT(1);
    setPlaying(false);
  }, [beta?.betaId, first]);

  useEffect(() => () => stopAnim(), []);

  const goto = useCallback(
    (i: number, animate = true) => {
      if (!beta) return;
      const j = Math.max(first, Math.min(count - 1, i));
      if (animate && j === step + 1) animateTo(j);
      else {
        stopAnim();
        setStep(j);
        setT(1);
      }
    },
    [beta, first, count, step, animateTo],
  );

  // autoplay loop
  useEffect(() => {
    if (!playing || !beta) return;
    if (t < 1) return;
    timer.current = setTimeout(() => {
      if (loopSteps && loopSteps.length) {
        const idx = loopSteps.indexOf(step);
        const next = loopSteps[(idx + 1) % loopSteps.length];
        if (next === step + 1) animateTo(next);
        else {
          // jump to the step before the practice step, then animate into it
          setStep(next - 1);
          setT(1);
          setTimeout(() => animateTo(next), 380);
        }
        return;
      }
      if (step >= count - 1) {
        setPlaying(false);
        return;
      }
      animateTo(step + 1);
    }, step === first && !loopSteps ? 350 : !loopSteps && adjacentFootsteps(beta, step) ? 180 : 750);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [playing, t, step, first, count, beta, animateTo, loopSteps]);

  const frame = useMemo(() => (route && beta ? frameAt(route, beta, step, t) : null), [route, beta, step, t]);

  const play = () => {
    if (!beta) return;
    if (!loopSteps && step >= count - 1) goto(first, false);
    setPlaying(true);
  };

  return {
    step,
    t,
    frame,
    playing,
    count,
    play,
    pause: () => setPlaying(false),
    toggle: () => playing ? setPlaying(false) : play(),
    next: () => goto(step + 1),
    prev: () => goto(step - 1, false),
    goto,
    limbs: LIMBS,
  };
}
