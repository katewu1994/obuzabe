import type { ContactTrace, Sequence } from '../contracts';
import { MOBILITY_VALUE } from '../types';
import type { RouteId } from '../wall';
import { acquire, RequestError } from './limits';
import { profile, routeFor } from './profiles';

/** Reconstruct numbered moves from a contiguous path. Never accept grip,
 * reach or success evidence computed by the client. */
export async function checkedSequence(input: {
  routeId: RouteId; heightCm: number; trace?: ContactTrace;
  step?: number; signature?: string; holdId?: string;
}): Promise<Sequence | undefined> {
  if (!input.trace) return;
  acquire('plan');
  const { routeId, heightCm, trace: { states, ape, mobility } } = input;
  const mu = MOBILITY_VALUE[mobility], invalid = new RequestError(400, 'invalid_sequence');
  if (new Set(states).size !== states.length) throw invalid;
  const { graph } = await profile(routeId, heightCm, ape);
  if (!graph.startUids.includes(states[0])) throw invalid;
  const route = routeFor(routeId);
  const moves: Sequence['moves'] = [];
  for (let i = 1; i < states.length; i++) {
    const from = states[i - 1], to = states[i];
    const edge = graph.edges[from].find(e => e.to === to);
    if (!edge || edge.mobNeed > mu || graph.states[from].mobNeed > mu || edge.footRaise > .4 * mu) throw invalid;
    if (!moves.length && !edge.handKey) continue;
    const hold = route.holds[edge.toHold];
    moves.push({ from, to, step: moves.length + 1, signature: edge.signature, holdId: hold.id, shape: hold.shape });
  }
  const last = moves.at(-1);
  if (!last) throw invalid;
  if (input.step === undefined) {
    if (!graph.topUids.includes(last.to)) throw invalid;
  } else if (input.step !== last.step || input.holdId !== last.holdId || input.signature !== last.signature) {
    throw invalid;
  }
  return { ape, mobility: mu, moves };
}
