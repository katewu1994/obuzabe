import type { Beta, RouteFile } from '../../types';
import type { StateGraph } from '../stateGen';
import type { Edge } from '../moveFeatures';
import { edgeCost, type CostCtx } from '../cost';
import { stability } from '../stability';
import { toBeta } from '../steps';
import { dijkstra } from './tsEngine';
import { supportCosts } from './support';

type Path = { path: Edge[]; start: string } | null;
type Costs = ReadonlyMap<Edge, number>;
export type Shortest = (penalty: ReadonlyMap<string, number>, costs: Costs) => Path | Promise<Path>;

/**
 * First minimise the worst move from mat to TOP. Then re-open every path
 * within that band for a separate minimum-total search. A single pass that
 * breaks peak ties by cost would lose cheaper prefixes before a shared crux.
 */
export function stableCosts(g: StateGraph, ctx: CostCtx): Costs {
  const costs = new Map<Edge, number>(), bands = new Map<Edge, number>();
  for (const [from, edges] of Object.entries(g.edges)) {
    if (g.states[from].mobNeed > ctx.personal.mobility) continue;
    for (const e of edges) {
      const risk = stability(e, ctx.personal);
      const cost = edgeCost(e, ctx, risk);
      if (!Number.isFinite(cost)) continue;
      costs.set(e, cost + (ctx.motionPenalties?.get(e) ?? 0));
      bands.set(e, risk.band);
    }
  }
  const best = dijkstra(g, e => bands.get(e) ?? Infinity, 'peak');
  if (!best) return new Map();
  const limit = best.path.reduce((max, e) => Math.max(max, bands.get(e)!), 0);
  for (const [e, band] of bands) if (band > limit) costs.delete(e);
  return costs;
}

export function localShortest(g: StateGraph, ctx: CostCtx) {
  return (penalty: ReadonlyMap<string, number>, costs = stableCosts(g, ctx)) =>
    dijkstra(g, e => (costs.get(e) ?? Infinity) * (e.handKey ? penalty.get(e.handKey) ?? 1 : 1));
}

/** Both engines follow the same cumulative penalty schedule and rescore on original costs. */
export async function candidates(route: RouteFile, g: StateGraph, ctx: CostCtx, k = 3,
  shortest: Shortest = localShortest(g, ctx), round = 1) {
  const eligible = stableCosts(g, ctx);
  if (!eligible.size) return [];
  const costs = supportCosts(route, g, ctx, eligible);
  const penal = new Map<string, number>(), seen = new Set<string>();
  const out: Beta[] = [];
  for (let it = 0; it < 6 && out.length < k; it++) {
    const result = await shortest(penal, costs);
    if (!result) break;
    const { path, start } = result;
    if (g.states[start].mobNeed > ctx.personal.mobility || path.some(e => !costs.has(e))) break;
    const seq = path.flatMap(e => e.handKey ? [e.handKey] : []).join(',');
    if (!seen.has(seq)) {
      seen.add(seq);
      // The fresh trajectory solve will rescore this candidate. Do not
      // count old motion penalties twice on moves shared with round one.
      const total = path.reduce((sum, e) => sum + costs.get(e)! - (ctx.motionPenalties?.get(e) ?? 0), 0);
      out.push(toBeta(route, g, path, start, total, ctx, `${g.profileId}:r${round}:b${out.length + 1}`));
    }
    const keys = new Set<string>();
    for (const e of path) {
      const h = route.holds[e.toHold];
      if (e.handKey && !h.isStart && !h.isTop) keys.add(e.handKey);
    }
    if (!keys.size) break;
    for (const key of keys) penal.set(key, (penal.get(key) ?? 1) * 1.5);
  }
  return out.sort((a, b) => a.totalCost - b.totalCost || a.metrics.steps - b.metrics.steps);
}
