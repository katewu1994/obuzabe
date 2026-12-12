import { bodyDims } from '../../body/anthropometry';
import { armExtension } from '../../body/extension';
import type { RouteFile } from '../../types';
import type { CostCtx } from '../cost';
import type { Edge } from '../moveFeatures';
import type { StateGraph } from '../stateGen';
import { toBeta } from '../steps';
import { dijkstra } from './tsEngine';

/** The graph has one low-mobility pose per contact set. It cannot know
 * how far this climber can straighten both arms between adjacent moves.
 * Sample the cheapest path once, then send identical, fixed costs to
 * either engine. No new edges are admitted to the minimum difficulty band. */
export function supportCosts(route: RouteFile, graph: StateGraph, ctx: CostCtx,
  costs: ReadonlyMap<Edge, number>) {
  const initial = dijkstra(graph, e => costs.get(e) ?? Infinity);
  if (!initial) return costs;
  const b = toBeta(route, graph, initial.path, initial.start, 0, ctx, 'support');
  if (b.metrics.armExtension! >= 0.8) return costs;

  // Charge a gradual, capped effort for prolonged flexion. Skip the
  // mounting stance, whose foot choices should remain independent.
  const { ratios } = armExtension(route, bodyDims(graph.heightCm, graph.ape), b.steps);
  const moves = initial.path.slice(b.entry.length - 1);
  const penalties = new Map(moves.map((edge, i) => [edge.to,
    ratios[i + 1].reduce((sum, r) => sum + 2 * Math.min(1, Math.max(0, (0.85 - r) / 0.16)), 0)]));
  const adjusted = new Map<Edge, number>();
  for (const [edge, cost] of costs) adjusted.set(edge, cost + (penalties.get(edge.to) ?? 0));
  return adjusted;
}
