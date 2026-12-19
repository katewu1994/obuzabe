import type { Personal } from '../../types';
import type { Edge } from '../moveFeatures';
import { demanding, stability } from '../stability';
import type { StateGraph } from '../stateGen';

type Line = {
  start: string; uid: string; path: Edge[]; feet: string;
  cost: number; demanding: number; warnings: number;
};

/** Keep the ordered hand moves from the engine. Between consecutive hand
 * moves only the feet can change, so we can visit the reachable stances
 * layer by layer. Keep two different foot histories per stance, then let
 * the full pose solver compare extension, practice matches and fatigue. */
export function footwork(g: StateGraph, seed: { start: string; path: Edge[] }, hands: string[], costs: ReadonlyMap<Edge, number>,
  personal: Personal, stable: boolean) {
  const compare = (a: Line, b: Line) => a.warnings - b.warnings
    || (stable ? a.demanding - b.demanding : 0) || a.cost - b.cost;
  // The original search priced the high step from the mat. Vary only
  // the footwork on the wall, once both shoes have left the mat.
  const mount = seed.path.slice(0, seed.path.findLastIndex(e => e.fromHold === null) + 1);
  const original = new Set(seed.path.map(e => e.to));
  let queue: Line[] = [{
    start: seed.start, uid: mount.at(-1)?.to ?? seed.start, path: mount, feet: '', cost: 0, demanding: 0, warnings: 0,
  }];
  for (const hand of hands) {
    const seen = new Map<string, Set<string>>(), next: Line[] = [];
    // Only stances with this pair of hand contacts are in the frontier.
    queue.sort(compare);
    while (queue.length) {
      const line = queue.shift()!;
      const histories = seen.get(line.uid) ?? new Set<string>();
      if (histories.size >= 2 || histories.has(line.feet)) continue;
      histories.add(line.feet);
      seen.set(line.uid, histories);
      if (line.path.length >= 80) continue;
      for (const e of g.edges[line.uid]) {
        const cost = costs.get(e);
        if (cost === undefined || (e.handKey && e.handKey !== hand)) continue;
        if (line.path.some(p => p.from === e.to)) continue;
        // The graph has no shoe widths or space for a second shoe on a
        // hold. Don't introduce additional foot matches during refinement.
        const { h } = g.states[e.to];
        if (h[2] === h[3] && !original.has(e.to)) continue;
        const risk = stability(e, personal);
        const candidate = {
          start: line.start, uid: e.to, path: [...line.path, e], cost: line.cost + cost,
          feet: e.handKey ? line.feet : line.feet + ',' + line.path.length + e.limb + e.toHold,
          warnings: line.warnings + risk.warnings,
          demanding: line.demanding + Number(demanding(risk, e.strain)),
        };
        if (e.handKey) next.push(candidate);
        else {
          const i = queue.findIndex(item => compare(item, candidate) > 0);
          if (i < 0) queue.push(candidate);
          else queue.splice(i, 0, candidate);
        }
      }
    }
    queue = next;
    if (!queue.length) break;
  }
  const options = new Map<string, Line>();
  for (const line of queue.sort(compare)) {
    if (g.topUids.includes(line.uid) && !options.has(line.feet)) options.set(line.feet, line);
    if (options.size === 2) break;
  }
  return [...options.values()];
}
