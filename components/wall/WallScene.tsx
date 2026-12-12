'use client';

import { useMemo } from 'react';
import type { BodyDims } from '@/lib/body/anthropometry';
import { playbackStep, type Frame } from '@/hooks/usePlayback';
import type { Beta, Limb, RouteFile, Vec } from '@/lib/types';
import { WALL, WALL_W, toSvg } from '@/lib/wall';
import { Climber, ClimberDefs, LOOK_LIME, type ClimberLook } from './Climber';
import { HoldsLayer, RouteOverlay, WallDefs, WallPanels } from './WallArt';

type Props = {
  route: RouteFile;
  routeColors: string[];
  beta: Beta | null;
  step: number;
  frame: Frame | null;
  dims: BodyDims;
  look?: ClimberLook;
  chip?: { text: string; accent?: string } | null;
  practiceHolds?: string[];
  flagHolds?: string[];
  othersDim?: number;
};

export function WallScene({ route, routeColors, beta, step, frame, dims, look = LOOK_LIME, chip, practiceHolds = [], flagHolds = [], othersDim = 0.5 }: Props) {
  const st = beta && playbackStep(beta, step);
  const handOrder = useMemo(() => {
    if (!beta) return undefined;
    const first = beta.steps[0].after.holds;
    const seq = [first.LH, first.RH, ...beta.steps.slice(1).filter((s) => s.movingLimb === 'LH' || s.movingLimb === 'RH').map((s) => s.to!)];
    return seq.filter((id, i) => id !== seq[i - 1]);
  }, [beta]);

  const coord = st?.coordination;
  const moving = st?.movingLimb ?? null;
  const supportHand: Limb | null = moving === 'LH' ? 'RH' : moving === 'RH' ? 'LH' : null;
  const barnAxis: [Vec, Vec] | null = useMemo(() => {
    if (!frame || !supportHand || !coord || coord.barnDoor < 0.6) return null;
    const hand = frame.ends[supportHand];
    const side = Math.sign(hand.x - frame.hip.x) || 1;
    const feet = (['LF', 'RF'] as const).map((l) => frame.ends[l]).filter((f) => Math.sign(f.x - frame.hip.x) === side);
    const foot = feet[0] ?? frame.ends[supportHand === 'LH' ? 'LF' : 'RF'];
    return [hand, foot];
  }, [frame, supportHand, coord]);

  const target = st?.to ? route.holds.find((h) => h.id === st.to) : null;
  const chipAt = target ? toSvg(target.center) : null;
  const chipOffset = target ? Math.max(target.w, target.h) / 2 + 7 : 0;
  const chipWidth = chip ? Math.max(28, measure(chip.text) + 12) : 0;
  const space = chipOffset + chipWidth;
  const chipLeft = !!chipAt && chipAt.x >= space &&
    (chipAt.x + space > WALL_W || chipAt.x < (frame?.hip.x ?? 0));

  return (
    <>
      <WallDefs routeColors={routeColors} />
      <ClimberDefs />
      <WallPanels />
      <HoldsLayer holds={WALL.holds} route={route} othersDim={othersDim} />
      <RouteOverlay route={route} handOrder={handOrder} opacity={0.75} />
      {practiceHolds.map((id) => {
        const h = route.holds.find((x) => x.id === id);
        if (!h) return null;
        const c = toSvg(h.center);
        return (
          <g key={id} pointerEvents="none">
            <circle cx={c.x} cy={c.y} r={Math.max(h.w, h.h) * 0.85 + 4} fill="none" stroke="#c8ef6b" strokeWidth={1.4} className="breathe" />
            <circle cx={c.x} cy={c.y} r={Math.max(h.w, h.h) * 0.85 + 4} fill="#c8ef6b" opacity={0.08} filter="url(#soft)" />
          </g>
        );
      })}
      {flagHolds.map((id) => {
        const h = route.holds.find((x) => x.id === id);
        if (!h) return null;
        const c = toSvg(h.center);
        return <circle key={`f-${id}`} cx={c.x} cy={c.y} r={Math.max(h.w, h.h) * 0.8 + 5} fill="none" stroke="#ff6b5e" strokeWidth={1.6} strokeDasharray="3 2.4" className="spin-slow" />;
      })}
      {frame && (
        <g key={beta?.betaId} className="rise">
          <Climber
            d={dims}
            hip={frame.hip}
            hipZ={frame.hipZ}
            mobility={beta?.metrics.mobNeed}
            ends={frame.ends}
            contacts={frame.contacts}
            motion={frame.motion}
            moving={frame.moving}
            target={frame.target}
            look={look}
            lockOff={coord && coord.lockOff >= 0.3 ? supportHand : null}
            barnAxis={barnAxis}
          />
        </g>
      )}
      {chip && chipAt && target && (
        <g transform={`translate(${chipAt.x + (chipLeft ? -chipOffset : chipOffset)},${chipAt.y})`} pointerEvents="none">
          {/* CSS animations replace an SVG transform attribute, so animate an inner group */}
          <g key={chip.text + target.id} className="rise">
            <ChipLabel text={chip.text} accent={chip.accent ?? route.color} left={chipLeft} w={chipWidth} />
          </g>
        </g>
      )}
    </>
  );
}

function ChipLabel({ text, accent, left, w }: { text: string; accent: string; left: boolean; w: number }) {
  const x = left ? -w : 0;
  return (
    <g>
      <rect x={x} y={-7.5} width={w} height={15} rx={7.5} fill="#121216" stroke={accent} strokeWidth={0.7} />
      <circle cx={left ? -6.5 : 6.5} cy={0} r={2.2} fill={accent} />
      <text x={x + (left ? 4.5 : 11.5)} y={2.4} fontSize={6.6} fontWeight={700} fill="#f4f1e8" fontFamily="var(--font-body)">
        {text}
      </text>
    </g>
  );
}

/** Rough text width in SVG units at font-size 6.6 (CJK counts double). */
function measure(s: string) {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 0x2e80 ? 6.6 : 3.7;
  return w;
}
