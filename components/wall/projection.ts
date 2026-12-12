import { jointOf, type BodyDims } from '@/lib/body/anthropometry';
import { kneesFit, solveLimb, straddlesHips, type Solution } from '@/lib/body/limb';
import { MOVE_MS } from '@/lib/body/motion';
import { motionFrame, type Motion, type Points } from '@/lib/body/poseFrame';
import { LIMBS, type Limb, type Step, type Vec } from '@/lib/types';

export type BodyFrame = {
  d: BodyDims;
  hip: Vec;
  hipZ?: number;
  mobility?: number;
  ends: Points;
  contacts: Record<Limb, boolean>;
  motion?: Motion;
};

type Joint = Solution['joint'];
const distance2 = (a: Joint, b: Joint) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
const LAST = Math.round(60 * MOVE_MS / 1000);

function swivels({ d, hip, hipZ, ends, mobility }: BodyFrame, limb: Limb) {
  const choices: Solution[] = [];
  const best = solveLimb(d, limb, hip, hipZ ?? d.dH, ends[limb], mobility, undefined, undefined, { collect: choices });
  return { best, choices };
}

// Find a continuous sequence through the feasible swivel angles. Both ends
// use the planner's exact static solution. Seeking has no history dependency.
function track(samples: BodyFrame[], limb: Limb, supportingKnee?: Joint[] | null) {
  type Node = { joint: Joint; cost: number; previous?: Node };
  let previous: Node[] = [];
  for (const [i, sample] of samples.entries()) {
    const { best, choices } = swivels(sample, limb);
    if (!best) return null;
    const candidates = i === 0 || i === LAST ? [best] : choices;
    previous = candidates.map(({ joint }) => {
      const node: Node = { joint, cost: previous.length ? Infinity : 0 };
      for (const parent of previous) {
        const xy = (parent.joint.x - joint.x) ** 2 + (parent.joint.y - joint.y) ** 2;
        const jump = Math.max(0, xy - (0.045 * sample.d.H) ** 2);
        const cost = parent.cost + distance2(parent.joint, joint) + jump ** 2;
        if (cost < node.cost) {
          node.previous = parent;
          node.cost = cost;
        }
      }
      // Prefer the low-strain planner branch for an otherwise steady limb.
      node.cost += 0.04 * distance2(joint, best.joint);
      // Open the knees before a wide landing. Keep this a soft preference
      // so a change of swivel branch cannot force a jump mid-swing.
      if (supportingKnee && !sample.contacts[limb]) {
        const { LF, RF } = sample.ends;
        const clearance = Math.min(1.15 * sample.d.hipW, RF.x - LF.x - .8 * sample.d.hipW);
        if (clearance > 0 && LF.x < sample.hip.x && RF.x > sample.hip.x) {
          const gap = (limb === 'LF' ? -1 : 1) * (joint.x - supportingKnee[i].x);
          node.cost += 4 * Math.max(0, clearance - gap) ** 2;
        }
      }
      return node;
    });
  }
  const path: Joint[] = [];
  for (let n: Node | undefined = previous[0]; n; n = n.previous) path.push(n.joint);
  return path.reverse();
}

type Tracks = Record<Limb, Joint[] | null>;
const cache = new WeakMap<Step, { arm: number; mobility: number; tracks: Tracks }>();
function guides(motion: Motion) {
  const { d, mobility, step } = motion;
  const hit = cache.get(step);
  if (hit && hit.arm === d.arm && hit.mobility === mobility) return hit.tracks;
  const samples = Array.from({ length: LAST + 1 }, (_, i) => ({ d, mobility, ...motionFrame(motion, i / LAST) }));
  const tracks = {} as Tracks;
  const foot = step.movingLimb;
  for (const limb of LIMBS) {
    if (limb !== foot || limb === 'LH' || limb === 'RH') tracks[limb] = track(samples, limb);
  }
  if (foot === 'LF' || foot === 'RF') tracks[foot] = track(samples, foot, tracks[foot === 'LF' ? 'RF' : 'LF']);
  cache.set(step, { arm: d.arm, mobility, tracks });
  return tracks;
}

/** Project the rigid body without rotating the roots or averaging joints.
 * Between checkpoints, select the closest currently feasible 3D solution. */
export function projectBody(frame: BodyFrame) {
  const { d, hip, hipZ, ends, contacts, mobility, motion } = frame;
  const roots = {} as Points;
  const joints = {} as Record<Limb, Joint>;
  const invalid: Limb[] = [];
  const tracks = motion && motion.t > 0 && motion.t < 1 ? guides(motion) : null;
  const tick = (motion?.t ?? 0) * LAST;
  const i = Math.floor(tick);
  const u = tick - i;
  const legs: Solution[][] = [];
  for (const limb of LIMBS) {
    roots[limb] = jointOf(limb, hip, d);
    const { best, choices } = swivels(frame, limb);
    if (limb === 'LF' || limb === 'RF') legs.push(choices);
    if (!best) {
      // The standing scale illustration (no hipZ) uses full anatomical
      // reach. For a planned frame a diagnostic swivel is a visible failure
      // in acceptance, even if the SVG can still draw it.
      if (hipZ !== undefined) invalid.push(limb);
      joints[limb] = solveLimb(d, limb, hip, hipZ ?? d.dH, ends[limb], mobility,
        undefined, undefined, { diagnostic: true })!.joint;
      continue;
    }
    const path = tracks?.[limb];
    let chosen = best;
    if (path) {
      let min = Infinity;
      for (const s of choices) {
        const delta = (1 - u) * distance2(s.joint, path[i]) + u * distance2(s.joint, path[i + 1]);
        if (delta < min) {
          min = delta;
          chosen = s;
        }
      }
    }
    joints[limb] = chosen.joint;
  }
  if (contacts.LF && contacts.RF && straddlesHips(d, hip.x, ends.LF, ends.RF)) {
    const fits = (left: Joint, right: Joint) => kneesFit(d, ends.RF.x - ends.LF.x, hip.x - left.x, right.x - hip.x);
    if (!fits(joints.LF, joints.RF)) {
      let min = Infinity;
      const { LF, RF } = joints;
      for (const a of legs[0]) for (const b of legs[1]) {
        if (!fits(a.joint, b.joint)) continue;
        const delta = distance2(a.joint, LF) + distance2(b.joint, RF);
        if (delta < min) {
          min = delta;
          joints.LF = a.joint;
          joints.RF = b.joint;
        }
      }
      if (!Number.isFinite(min)) invalid.push('LF', 'RF');
    }
  }
  if (invalid.length && process.env.NODE_ENV === 'development') {
    console.warn('No feasible 3D swivel for the playback pose', { step: motion?.step.index, t: motion?.t, invalid });
  }
  return { roots, ends, joints, invalid };
}
