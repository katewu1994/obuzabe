import { compareSchema } from '@/lib/contracts';
import { sharedSplit } from '@/lib/planner/compare';
import { directMove } from '@/lib/planner/directMove';
import { firstDivergence } from '@/lib/planner/steps';
import { endpoint, json } from '@/lib/server/http';
import { acquire } from '@/lib/server/limits';
import { getSettings } from '@/lib/server/memory';
import { emptyMemory } from '@/lib/server/memoryModel';
import { planner } from '@/lib/server/plan';
import { profile, routeFor } from '@/lib/server/profiles';
import { DEFAULT_WEIGHTS } from '@/lib/types';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const { routeId, h1, h2, ape } = await json(req, compareSchema);
  acquire('plan');
  const route = routeFor(routeId);
  const plan = planner((await getSettings(budget)).engine, budget, () => {});
  // Isolate the height difference. Both climbers use the same neutral baseline.
  const best = async (height: number) => {
    const p = await profile(routeId, height, ape);
    const betas = await plan(route, p, { w: DEFAULT_WEIGHTS, avoid: {}, practice: {}, personal: emptyMemory().personal }, 1);
    return { beta: betas[0] ?? null, graph: p.graph };
  };
  const first = await best(h1);
  const second = h1 === h2 ? first : await best(h2);
  const a = first.beta, b = second.beta;
  const split = a && b ? firstDivergence(a, b) : null;
  const shared = sharedSplit(route, a, b, split);
  const tallMove = shared && (h1 > h2 ? a?.steps[shared.a] : b?.steps[shared.b]);
  const shorterGraph = h1 < h2 ? first.graph : second.graph;
  const blocked = tallMove?.to && directMove(shorterGraph, tallMove, 1) === false
    ? { height: shorterGraph.heightCm, hold: tallMove.to } : null;
  return { a, b, split, shared, blocked };
});
