import { bodyDims } from '../../body/anthropometry';
import { armExtension } from '../../body/extension';
import type { RouteFile } from '../../types';
import type { CostCtx } from '../cost';
import type { Edge } from '../moveFeatures';
import type { StateGraph } from '../stateGen';
import { toBeta } from '../steps';
import { EXTENSION_TARGET } from '../stability';
import { dijkstra } from './tsEngine';

type Costs = ReadonlyMap<Edge, number>;

/** A contact set alone cannot tell how far the climber can straighten
 * both arms between moves. Check the replacement too. Keep the best
 * observed extension if bounded feedback cannot meet the target. */
export function supportCosts(route: RouteFile, graph: StateGraph, ctx: CostCtx,
  preferred: Costs, withinBand?: Costs) {
  const dims = bodyDims(graph.heightCm, graph.ape);
  let best = preferred, extension = -1;
  // First try the fewest warnings. Only reconsider other paths in the
  // same minimax band if the climber would stay bunched up throughout.
  for (const base of [preferred, withinBand]) {
    if (!base) break;
    let costs = base;
    const penalties = new Map<string, number>();
    for (let pass = 0; pass <= 2; pass++) {
      const result = dijkstra(graph, e => costs.get(e) ?? Infinity);
      if (!result) break;
      const b = toBeta(route, graph, result.path, result.start, 0, ctx, 'support');
      const median = b.metrics.armExtension;
      if (median >= EXTENSION_TARGET) return costs;
      if (base === preferred && median > extension) {
        best = costs;
        extension = median;
      }
      if (pass === 2) break;
      // Cap the cost per stance, even if two sampled paths share it.
      // Keep mounting independent of the on-wall extension target.
      const { ratios } = armExtension(route, dims, b.steps);
      for (const [i, edge] of result.path.slice(b.entry.length - 1).entries()) {
        const bend = ratios[i + 1].reduce((sum, r) =>
          sum + 2 * Math.min(1, Math.max(0, (0.85 - r) / 0.16)), 0);
        penalties.set(edge.to, Math.max(penalties.get(edge.to) ?? 0, bend));
      }
      const adjusted = new Map<Edge, number>();
      for (const [edge, cost] of base) adjusted.set(edge, cost + (penalties.get(edge.to) ?? 0));
      costs = adjusted;
    }
  }
  return best;
}
