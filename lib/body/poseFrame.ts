import { LIMBS, type Limb, type Step, type Vec } from '../types';
import { isHand, type BodyDims } from './anthropometry';
import { lerp } from './ik';
import { kneesFit, solveLimb, straddlesHips } from './limb';
import { motionAt, MOVE_MS, REACH_MS, SHIFT_MS, type BodyPosition } from './motion';

export type Points = Record<Limb, Vec>;
export type Motion = {
  step: Step; t: number; before: Points; after: Points; d: BodyDims; mobility: number;
};
export type Frame = BodyPosition & {
  ends: Points;
  contacts: Record<Limb, boolean>;
  moving: Limb | null;
  target: Vec | null;
  motion?: Motion;
};

const ALL = { LH: true, RH: true, LF: true, RF: true };
const ZERO = { x: 0, y: 0 };

// A toe lifts first and arrives from above. The correction vanishes at both
// ends, so varying the arc cannot move an anchor or change a contact time.
function sweep({ before, after }: Motion, limb: Limb, u: number, correction: Vec): Vec {
  const from = before[limb], to = after[limb];
  const foot = !isHand(limb);
  const side = limb[0] === 'L' ? -1 : 1;
  const lift = Math.min(foot ? 10 : 6, Math.hypot(to.x - from.x, to.y - from.y) * 0.16);
  const arc = Math.sin(Math.PI * u);
  const vertical = foot ? u - u * Math.max(0, 1 - 4 * u) ** 2 + (1 - u) * Math.max(0, 4 * u - 3) ** 2 : u;
  return {
    x: lerp(from.x, to.x, u) + arc * (side * lift * (foot ? 0.8 : 0.3) + correction.x),
    y: Math.max(0, lerp(from.y, to.y, vertical) + arc * (lift + correction.y)),
  };
}

function reachable({ d, mobility }: Motion, limb: Limb, p: BodyPosition, end: Vec) {
  return !!solveLimb(d, limb, p.hip, p.hipZ, end, mobility, undefined, mobility);
}

// Try a family of smooth arcs in order of increasing deviation. A single
// correction for the whole swing avoids jitter from per-frame endpoint clamps.
function chooseArc(motion: Motion, limb: Limb): Vec {
  const samples: ReturnType<typeof motionAt>[] = [];
  for (let ms = 25; ms < REACH_MS; ms += 25) {
    samples.push(motionAt(motion.step, (SHIFT_MS + ms) / MOVE_MS));
  }
  const fits = (offset: Vec) => samples.every(p => reachable(motion, limb, p, sweep(motion, limb, p.u, offset)));
  // For a high lateral step, lead outwards before raising the toe. A purely
  // upward arc can trap the knee on the opposite side of its swivel plane.
  if (!isHand(limb) && motion.after.RF.x - motion.after.LF.x > 2 * motion.d.hipW) {
    const side = limb === 'LF' ? -1 : 1;
    const dx = side * (motion.after[limb].x - motion.before[limb].x);
    const dy = motion.after[limb].y - motion.before[limb].y;
    const radius = Math.min(.05 * motion.d.H, dx * .2, dy * .15);
    const outside = { x: side * radius, y: -.75 * radius };
    if (radius > 0 && fits(outside)) return outside;
  }
  if (fits(ZERO)) return ZERO;
  for (let r = 0.02; r <= 0.24; r += 0.02) {
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      const offset = { x: r * motion.d.H * Math.cos(angle), y: r * motion.d.H * Math.sin(angle) };
      if (fits(offset)) return offset;
    }
  }
  return ZERO;
}

// Steps and their endpoints are immutable within a beta. Do not key the arc
// by frame number or by the order in which playback visits the frames.
const arcs = new WeakMap<Step, { arm: number; mobility: number; correction: Vec }>();

function freePoint(motion: Motion, limb: Limb, p: BodyPosition, u: number): Vec {
  const { d, step, mobility } = motion;
  let arc = arcs.get(step);
  if (!arc || arc.arm !== d.arm || arc.mobility !== mobility) {
    arc = { arm: d.arm, mobility, correction: chooseArc(motion, limb) };
    arcs.set(step, arc);
  }
  const point = sweep(motion, limb, u, arc.correction);
  if (reachable(motion, limb, p, point)) return point;
  // A thin hole between checkpoints, or a swing requiring more than one
  // control point. Only the airborne extremity is allowed to move.
  for (let r = 0.005; r <= 0.5; r *= 1.5) {
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8;
      const end = { x: point.x + r * d.H * Math.cos(angle), y: point.y + r * d.H * Math.sin(angle) };
      if (end.y >= 0 && reachable(motion, limb, p, end)) return end;
    }
  }
  return point; // Projection reports a failed strict solve.
}

function supported(motion: Motion, p: BodyPosition, ends: Points, free: Limb | null) {
  const { d, mobility } = motion;
  const wide = free !== 'LF' && free !== 'RF' && straddlesHips(d, p.hip.x, ends.LF, ends.RF);
  let left = 0;
  for (const limb of LIMBS) {
    if (limb === free) continue;
    const solution = solveLimb(d, limb, p.hip, p.hipZ, ends[limb], mobility, undefined,
      wide && !isHand(limb) ? undefined : mobility);
    if (!solution) return false;
    if (limb === 'LF') left = p.hip.x - solution.joint.x;
    if (limb === 'RF' && wide && !kneesFit(d, ends.RF.x - ends.LF.x, left, solution.joint.x - p.hip.x)) return false;
  }
  return true;
}

export function motionFrame(motion: Motion, t: number): Frame {
  const { step, before, after } = motion;
  const m = step.movingLimb;
  if (!m || t >= 1) return { hip: step.after.hip, hipZ: step.after.hipZ, ends: after, contacts: ALL, moving: null, target: null };
  if (t <= 0) return { hip: step.before.hip, hipZ: step.before.hipZ, ends: before, contacts: ALL, moving: null, target: null };
  const sample = motionAt(step, t);
  const moving = sample.phase === 'reach' && sample.u > 0 && sample.u < 1 ? m : null;
  const landed = sample.phase === 'settle' || sample.phase === 'reach' && sample.u >= 1;
  const ends = landed ? after : before;
  let position = sample;
  // The graph verifies every 50 ms. Between those checkpoints a narrow
  // non-convex gap can remain. Move along the *same* planned segment only.
  const tick = t * MOVE_MS / 50;
  if (Math.abs(tick - Math.round(tick)) > 1e-8 && !supported(motion, sample, ends, moving)) {
    for (const n of [Math.round(tick), Math.round(tick) + Math.sign(tick - Math.round(tick))]) {
      const nearby = motionAt(step, n * 50 / MOVE_MS);
      if (supported(motion, nearby, ends, moving)) {
        position = nearby;
        break;
      }
    }
  }
  const { hip, hipZ } = position;
  if (!moving) return { hip, hipZ, ends, contacts: ALL, moving: null, target: landed ? null : after[m] };
  return {
    hip, hipZ, ends: { ...ends, [m]: freePoint(motion, m, position, sample.u) },
    contacts: { ...ALL, [m]: false }, moving, target: after[m],
  };
}
