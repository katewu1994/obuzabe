import { LIMBS, type Step } from '../types';
import { stateUid, type StateGraph } from './stateGen';

/** Check a counterfactual in the other climber's graph. Absence means the
 * discrete planner has no such direct move, not that a human cannot do it. */
export function directMove(graph: StateGraph, step: Step, mobility: number) {
  const start = stateUid(graph.profileId, LIMBS.map(l => step.before.holds[l]));
  const end = stateUid(graph.profileId, LIMBS.map(l => step.after.holds[l]));
  if (!graph.edges[start] || !step.movingLimb) return undefined;
  return graph.edges[start].some(e => e.to === end && e.limb === step.movingLimb
    && e.mobNeed <= mobility && e.footRaise <= 0.4 * mobility && e.reachRatio <= 1);
}
