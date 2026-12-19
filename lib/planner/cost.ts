import { DEFAULT_WEIGHTS, type Personal, type Weights, type Goal } from '../types';
import type { Edge } from './moveFeatures';
import { matchWeight } from './signature';
import { stability } from './stability';
import { experienceCost } from './experience';

const GOAL_WEIGHTS: Record<Goal, (keyof Weights)[]> = {
  fewerSteps: ['step'], closerReach: ['reach'], fewerMatches: ['match'], lowerFeet: ['highFoot'],
  goodHolds: ['grip'], stable: ['barn', 'lock', 'strain'],
};
export function goalWeights(goals: Goal[]) {
  const w = { ...DEFAULT_WEIGHTS };
  for (const goal of new Set(goals)) for (const k of GOAL_WEIGHTS[goal]) w[k] *= 2;
  return w;
}

export type CostCtx = {
  stable?: boolean;
  w: Weights; avoid: Record<string, number>; practice: Record<string, number>; personal: Personal;
  /** Search-only penalties learned in this request's preceding solve. */
  motionPenalties?: ReadonlyMap<Edge, number>;
};

export function edgeCost(e: Edge, c: CostCtx, risk = stability(e, c.personal), setup = e.fromHold === null): number {
  const { w, personal } = c;
  const f = personal.fear;
  const mu = personal.mobility;
  if (risk.reach > 1 || e.mobNeed > mu || e.footRaise > 0.4 * mu) return Infinity;
  const avoidW = setup ? 0 : matchWeight(e.signature, c.avoid);
  const practiceW = setup ? 0 : matchWeight(e.signature, c.practice);
  // A deliberate weight transfer is free up to half a leg length. Charge
  // only a small overhead per contact so a stabilising step can pay off.
  const effort =
    0.15 * w.step +
    w.reach * (10 * Math.max(0, risk.reach - 0.6) ** 2 + (e.travelCost ?? 0)) +
    w.hip * f * Math.max(0, e.hipShift - 0.5) +
    w.match * (e.isMatch ? 1 : 0) +
    w.highFoot * f * (Math.max(0, e.footRaise) + 3 * (e.entryLoad ?? 0)) +
    w.grip * risk.grip +
    w.cross * (e.crossed ? 1 : 0) +
    w.barn * e.barnDoor +
    w.lock * e.lockOff +
    w.stance * (Math.max(0, e.stanceWidth - 2.5 * mu) + (e.supportCost ?? 0)) +
    w.strain * e.strain + w.hipOut * e.hipOut + 2 * w.avoid * avoidW;
  // A practice target can discount effort, never the underlying physical load.
  const discomfort = (f - 1) * w.barn * risk.imbalance ** 2;
  const learned = setup ? effort : Math.max(.05, effort + experienceCost(e, personal));
  return 2 * risk.exposure + discomfort + learned * (1 - 0.7 * practiceW) + e.eps;
}
