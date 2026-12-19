import { jointOf, type BodyDims } from '../body/anthropometry';
import { distance, hipOut, type Placement } from '../body/feasibility';
import { LIMBS, type Hold, type Limb, type Shape, type Vec } from '../types';
import { dir8, holdType, makeSignature } from './signature';
import type { StateNode } from './stateGen';

export type Edge = {
  from: string;
  to: string;
  limb: Limb;
  li: number;
  fromHold: number | null;
  toHold: number;
  reachRatio: number;
  reachKey: string;
  hipShift: number;
  isMatch: boolean;
  footRaise: number;
  stepUp: number;
  entryLoad: number;
  gripCost: number;
  supportGrips: { shape: Shape; cost: number }[];
  releaseGap: number;
  gripShape: Shape;
  crossed: boolean;
  signature: string;
  handKey: string | null;
  tHip: Vec;
  barnDoor: number;
  lockOff: number;
  stanceWidth: number;
  travelCost: number;
  supportCost: number;
  offBase: number;
  highToe: number;
  eps: number;
  tHipZ: number;
  mobNeed: number;
  strain: number;
  strainJoint: Placement['strainJoint'];
  hipOut: number;
};

const BASE: Record<Shape, [number, number]> = {
  jug: [0.1, 0.1], volume: [0.35, 0.15], unknown: [0.5, 0.4], pinch: [0.55, 0.5],
  pocket: [0.55, 0.6], crimp: [0.6, 0.45], sloper: [0.75, 0.55], foothold: [9, 0.35],
};

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

export function gripCost(hold: Hold, hand: boolean, tHip: Vec): number {
  const base = BASE[hold.shape][hand ? 0 : 1];
  const ref = hand ? 8 : 5;
  const size = Math.min(1.6, Math.max(1, Math.sqrt(ref / Math.max(hold.w, hold.h))));
  let direction = 1;
  if (hand) {
    const labelled = hold.loadDir !== null;
    const ld = ((labelled ? hold.loadDir! : 270) * Math.PI) / 180;
    const v = Math.atan2(tHip.y - hold.handPoint.y, tHip.x - hold.handPoint.x);
    const k = labelled ? 0.8 : 0.4;
    direction = 1 + (k * (1 - Math.cos(v - ld))) / 2;
  }
  const sloper = hand && hold.shape === 'sloper' && tHip.y > hold.center.y ? 1.3 : 1;
  return base * size * direction * sloper;
}

export function coordination(d: BodyDims, li: number, tHip: Vec, before: Vec[], after: Vec[]) {
  const hand = li < 2;
  // coordination (spec 6.4)
  let barnDoor = 0;
  let lockOff = 0;
  if (hand) {
    const support = before[li === 0 ? 1 : 0];
    const sideA = Math.sign(support.x - tHip.x) || 1;
    const bFeet = [before[2], before[3]].filter((f) => Math.sign(f.x - tHip.x) === -sideA);
    if (bFeet.length === 0) barnDoor = Math.min(1, Math.abs(tHip.x - support.x) / (d.shoulderW / 2));
    else barnDoor = Math.max(0, 1 - Math.max(...bFeet.map((f) => Math.abs(f.x - tHip.x))) / (0.25 * d.leg));
    const sj = jointOf(LIMBS[li === 0 ? 1 : 0], tHip, d);
    const sr = distance(sj, support) / d.armMax;
    lockOff = Math.min(1, Math.max(0, 0.45 - sr) / 0.45);
  } else {
    for (const hi of [0, 1]) {
      const r = distance(jointOf(LIMBS[hi], tHip, d), before[hi]) / d.armMax;
      lockOff += Math.max(0, 0.45 - r) / 0.45;
    }
    lockOff = Math.min(1, lockOff);
  }
  const stanceWidth = Math.abs(after[2].x - after[3].x) / d.hipW;
  // Endpoint reach alone can make a long sweep look easy if the hip follows it.
  // Let two smaller steps compete with that sweep, regardless of the last limb.
  const travel = distance(before[li], after[li]) / (hand ? d.arm : d.leg);
  const travelCost = 4 * Math.max(0, travel - (hand ? 1.2 : 0.75)) ** 2;

  // A narrow stance is especially unstable with matched hands. Include takeoff
  // as well as landing so a free choice of starting stance cannot hide a match.
  const crowded = (p: Vec[]) => {
    const feet = Math.max(0, 1 - distance(p[2], p[3]) / (0.6 * d.hipW));
    const grips = Math.max(0, 1 - distance(p[0], p[1]) / d.shoulderW);
    return feet * (1 + grips);
  };
  const supportFoot = before[li === 2 ? 3 : 2];
  const offBalance = hand ? 0 : Math.max(0, Math.abs(tHip.x - supportFoot.x) / d.hipW - 1);
  const supportCost = 2 * (crowded(before) + crowded(after)) + offBalance ** 2;
  return { barnDoor, lockOff, stanceWidth, travelCost, supportCost };
}

export function moveFeatures(d: BodyDims, holds: Hold[], li: number, from: StateNode, to: StateNode,
  t: Placement, before: Vec[], after: Vec[], mobNeed: number): Edge {
  const limb = LIMBS[li], hand = li < 2;
  const source = from.h[li], dest = to.h[li];
  if (typeof dest !== 'number') throw new Error('Moves must land on a wall hold');
  const target = holds[dest], dir = dir8(before[li], after[li]);
  const reachRatio = t.ratios[li];
  // Raising the hips can make a high step look low. Measure how much higher
  // the new toe goes than both old toes, without charging a trailing foot
  // for catching up or a small adjustment for the full height of a stance.
  const support = li === 2 ? 3 : 2;
  const stepUp = hand ? 0 : Math.max(0, after[li].y - Math.max(before[li].y, before[support].y)) / d.leg;
  const balance = coordination(d, li, t.hip, before, after);
  // Check the settled stance as well as the swing. A reach may end with
  // both feet on one side of the hips or the climber still bunched up.
  const left = Math.min(after[2].x, after[3].x), right = Math.max(after[2].x, after[3].x);
  const offBase = Math.max(0, left - to.hip.x, to.hip.x - right) / d.hipW;
  const highToe = (Math.max(after[2].y, after[3].y) - to.hip.y) / d.leg;
  // While reaching, only the stationary hand can resist a swing. When
  // stepping, the two hands share the load at the new hip position.
  const supportGrips = ([0, 1] as const).filter(i => i !== li).map(i => {
    const hold = holds[from.h[i]];
    return { shape: hold.shape, cost: gripCost(hold, true, t.hip) };
  });
  // Just before touch the moving limb cannot carry weight yet. Measure
  // the lateral gap to the remaining foot or the interval between both.
  const releaseGap = (hand ? Math.max(0, left - t.hip.x, t.hip.x - right)
    : Math.abs(t.hip.x - before[support].x)) / d.hipW;
  // While the supporting shoe is still on the mat, the starting stance
  // can leave space for the other shoe to pass. Vertical separation alone
  // can make feet directly above one another look well spaced.
  if (typeof source !== 'number' && typeof from.h[support] !== 'number') {
    const clearance = (after[3].x - after[2].x) / d.hipW;
    balance.supportCost += 2 * Math.max(0, 1 - clearance / 0.5) ** 2;
  }
  return {
    from: from.uid, to: to.uid, limb, li, fromHold: typeof source === 'number' ? source : null, toHold: dest,
    reachRatio, reachKey: `${limb}:${dir}`,
    hipShift: (distance(from.hip, t.hip) + distance(t.hip, to.hip)) / d.leg,
    isMatch: to.h[0] === to.h[1],
    footRaise: hand ? 0 : (after[li].y - t.hip.y) / d.leg,
    stepUp, offBase, highToe,
    entryLoad: typeof source === 'number' ? 0 : 2 * (Math.max(0, stepUp - 0.35) / 0.1) ** 2,
    gripCost: gripCost(target, hand, t.hip), supportGrips, releaseGap,
    gripShape: target.shape, crossed: after[0].x - after[1].x > 0.15 * d.shoulderW || after[2].x > after[3].x,
    signature: makeSignature(limb, dir, reachRatio, holdType(target)),
    handKey: hand ? `${limb}:${target.id}` : null,
    tHip: t.hip, tHipZ: t.hipZ, mobNeed, strain: Math.max(t.strain, to.strain),
    strainJoint: t.strain >= to.strain ? t.strainJoint : to.strainJoint,
    hipOut: hipOut(d, t.hipZ), ...balance,
    eps: hash01(from.uid + '>' + to.uid) * 1e-7,
  };
}
