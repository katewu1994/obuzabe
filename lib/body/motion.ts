import type { Step, Vec } from '../types';
import { easeInOut, lerp, lerpVec } from './ik';

export const SHIFT_MS = 300;
export const REACH_MS = 450;
export const SETTLE_MS = 350;
export const MOVE_MS = SHIFT_MS + REACH_MS + SETTLE_MS;

export type BodyPosition = { hip: Vec; hipZ: number };
export function interpolateHip(a: BodyPosition, b: BodyPosition, u: number) {
  return { hip: lerpVec(a.hip, b.hip, u), hipZ: lerp(a.hipZ, b.hipZ, u) };
}

/** Lift only after loading the other contacts. Plant before standing up on the new hold. */
export function motionAt(step: Step, t: number) {
  const ms = Math.min(1, Math.max(0, t)) * MOVE_MS;
  const load = step.load ?? step.before;
  const touch = { hip: step.transitionHip ?? step.after.hip, hipZ: step.transitionHipZ ?? step.after.hipZ };
  const phase = ms < SHIFT_MS ? 'shift' : ms < SHIFT_MS + REACH_MS ? 'reach' : 'settle';
  const u = easeInOut(phase === 'shift' ? ms / SHIFT_MS : phase === 'reach'
    ? (ms - SHIFT_MS) / REACH_MS : (ms - SHIFT_MS - REACH_MS) / SETTLE_MS);
  const position = phase === 'shift' ? interpolateHip(step.before, load, u) : phase === 'reach'
    ? interpolateHip(load, touch, u) : interpolateHip(touch, step.after, u);
  return { ...position, phase, u };
}

/** Include spatial samples and every 50 ms playback checkpoint for this phase. */
export function samples(n: number, duration: number) {
  const steps = new Set<number>();
  for (let i = 1; i < n; i++) steps.add(i / n);
  for (let ms = 50; ms < duration; ms += 50) steps.add(easeInOut(ms / duration));
  return steps;
}
