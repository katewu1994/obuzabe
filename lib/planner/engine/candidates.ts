import type { Beta, RouteFile } from '../../types';
import type { StateGraph } from '../stateGen';
import type { Edge } from '../moveFeatures';
import { edgeCost, type CostCtx } from '../cost';
import { comparePlans, stability } from '../stability';
import { toBeta } from '../steps';
import { dijkstra, optimalPrefixes } from './tsEngine';
import { supportCosts } from './support';
import { footwork } from './footwork';

type Path = { path: Edge[]; start: string } | null;
type Costs = ReadonlyMap<Edge, number>;
export type Shortest = (penalty: ReadonlyMap<string, number>, costs: Costs) => Path | Promise<Path>;

/**
 * Minimise the worst move from mat to TOP, then the number of reach and
 * swing warnings, then effort. Separate passes retain all tied prefixes
 * ahead of a shared crux. Both engines receive the same eligible moves.
 */
function searchCosts(g: StateGraph, ctx: CostCtx) {
  const costs = new Map<Edge, number>(), bands = new Map<Edge, number>();
  const warnings = new Map<Edge, number>();
  const start = g.states[g.startUids[0]]?.h;
  for (const [from, edges] of Object.entries(g.edges)) {
    if (g.states[from].mobNeed > ctx.personal.mobility) continue;
    const hands = g.states[from].h;
    const mounting = start && hands[0] === start[0] && hands[1] === start[1];
    for (const e of edges) {
      const risk = stability(e, ctx.personal);
      const cost = edgeCost(e, ctx, risk, mounting && e.li >= 2);
      if (!Number.isFinite(cost)) continue;
      costs.set(e, cost + (ctx.motionPenalties?.get(e) ?? 0));
      bands.set(e, risk.band);
      if (risk.warnings) warnings.set(e, risk.warnings);
    }
  }
  const best = dijkstra(g, e => bands.get(e) ?? Infinity, 'peak');
  if (!best) return { preferred: new Map<Edge, number>() };
  const limit = best.path.reduce((max, e) => Math.max(max, bands.get(e)!), 0);
  for (const [e, band] of bands) if (band > limit) costs.delete(e);
  if (best.path.some(e => warnings.has(e))) {
    // Only keep edges that preserve an optimal prefix. Warning counts
    // telescope along any surviving path, even after diversity penalties.
    const count = (e: Edge) => costs.has(e) ? warnings.get(e) ?? 0 : Infinity;
    const prefix = optimalPrefixes(g, count);
    const preferred = new Map<Edge, number>();
    for (const [e, cost] of costs) {
      const before = prefix.get(e.from);
      if (before !== undefined && before + count(e) === prefix.get(e.to)) preferred.set(e, cost);
    }
    return { preferred, withinBand: costs };
  }
  return { preferred: costs };
}

export function stableCosts(g: StateGraph, ctx: CostCtx): Costs {
  return searchCosts(g, ctx).preferred;
}

export function localShortest(g: StateGraph, ctx: CostCtx) {
  return (penalty: ReadonlyMap<string, number>, costs = stableCosts(g, ctx)) =>
    dijkstra(g, e => (costs.get(e) ?? Infinity) * (e.handKey ? penalty.get(e.handKey) ?? 1 : 1));
}

/** Both engines follow the same cumulative penalty schedule and rescore on original costs. */
export async function candidates(route: RouteFile, g: StateGraph, ctx: CostCtx, k = 3,
  shortest: Shortest = localShortest(g, ctx), round = 1) {
  const { preferred, withinBand } = searchCosts(g, ctx);
  if (!preferred.size) return [];
  const costs = supportCosts(route, g, ctx, preferred, withinBand);
  const penal = new Map<string, number>(), evaluated = new Set<string>();
  const out = new Map<string, Beta>();
  for (let it = 0; it < 6 && out.size < k; it++) {
    const result = await shortest(penal, costs);
    if (!result) break;
    const { path, start } = result;
    if (g.states[start].mobNeed > ctx.personal.mobility || path.some(e => !costs.has(e))) break;
    const hands = path.flatMap(e => e.handKey ? [e.handKey] : []);
    const seq = hands.join(',');
    const options = out.has(seq) ? [] : footwork(g, result, hands, costs, ctx.personal, !!ctx.stable);
    for (const line of [result, ...options]) {
      const key = [line.start, ...line.path.map(e => e.to)].join('>');
      if (evaluated.has(key)) continue;
      evaluated.add(key);
      // The fresh trajectory solve will rescore this candidate. Do not
      // count old motion penalties twice on moves shared with round one.
      const total = line.path.reduce((sum, e) => sum + costs.get(e)! - (ctx.motionPenalties?.get(e) ?? 0), 0);
      const prev = out.get(seq);
      const beta = toBeta(route, g, line.path, line.start, total, ctx, prev?.betaId ?? `${g.profileId}:r${round}:b${out.size + 1}`);
      if (!prev || comparePlans(beta, prev) < 0) out.set(seq, beta);
    }
    const keys = new Set<string>();
    for (const e of path) {
      const h = route.holds[e.toHold];
      if (e.handKey && !h.isStart && !h.isTop) keys.add(e.handKey);
    }
    if (!keys.size) break;
    for (const key of keys) penal.set(key, (penal.get(key) ?? 1) * 1.5);
  }
  return [...out.values()].sort(comparePlans);
}
