import { coachNote } from '../agent/coach';
import { reflection, reviewedCandidates } from '../agent/policy';
import type { AgentRequest } from '../contracts';
import { comparisonResult } from '../planner/compare';
import { goalWeights } from '../planner/cost';
import { candidates } from '../planner/engine/candidates';
import { parseSignature } from '../planner/signature';
import { generateGraph } from '../planner/stateGen';
import { DEFAULT_WEIGHTS, MOBILITY_VALUE, type AgentEvent } from '../types';
import { ROUTES, type RouteId } from '../wall';

const neutral = { reachMult: {}, gripMult: {}, fear: 1, mobility: 1 };

// No storage, service bindings or model clients. Each job owns its graphs.
export async function readSample(req: AgentRequest): Promise<AgentEvent[]> {
  const start = performance.now();
  const route = ROUTES[req.routeId];
  const graph = generateGraph(route, req.heightCm, req.ape);
  const mobility = MOBILITY_VALUE[req.mobility];
  const ctx = { w: goalWeights(req.goals), stable: req.goals.includes('stable'), avoid: {}, practice: {}, personal: { ...neutral, mobility } };
  let betas = await candidates(route, graph, ctx);
  if (!betas.length) return [{ type: 'error', message: 'unreachable', requests: 0 }];
  const { hints, adjusted } = reflection(betas[0], req, ctx.w);
  if (hints.length) {
    const revised = reviewedCandidates(betas[0], await candidates(route, graph, { ...ctx, w: adjusted }, 3, undefined, 2));
    if (revised.length) betas = revised;
  }
  const items = betas.map(({ betaId, metrics: m, totalCost }, i) => ({
    betaId, totalCost, steps: m.steps, crux: m.crux, maxReach: m.maxReach, matches: m.matches,
    avoidHits: 0, practiceHits: 0, recommended: i === 0, demandingMoves: m.demandingMoves.length,
  }));
  const events: AgentEvent[] = [{ type: 'candidates', items, betas }];
  for (const beta of betas) {
    for (const step of beta.steps.slice(1)) {
      const { ja, en, refs } = coachNote(step, parseSignature(step.signature!).type, mobility);
      events.push({ type: 'explanation', stepIndex: step.index, ja, en, refs: [beta.betaId, ...refs] });
    }
  }
  events.push({ type: 'done', requests: 0, timingMs: Math.round(performance.now() - start) });
  return events;
}

export async function compareSample(routeId: RouteId, h1: number, h2: number, ape: number) {
  const route = ROUTES[routeId];
  const best = async (height: number) => {
    const graph = generateGraph(route, height, ape);
    const [beta] = await candidates(route, graph, { w: DEFAULT_WEIGHTS, avoid: {}, practice: {}, personal: neutral }, 1);
    return { beta: beta ?? null, graph };
  };
  const first = await best(h1);
  return comparisonResult(route, first, h1 === h2 ? first : await best(h2));
}
