import type { StateGraph } from '../stateGen';
import type { Edge } from '../moveFeatures';

/** Path extension is monotone for both nonnegative sums and bottlenecks. */
function* settled(g: StateGraph, cost: (e: Edge) => number, mode: 'sum' | 'peak') {
  const distMap = new Map<string, number>();
  const prev = new Map<string, Edge | null>();
  const heap: [number, string][] = [];
  const push = (d: number, u: string) => {
    heap.push([d, u]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  for (const u of g.startUids) {
    distMap.set(u, 0);
    prev.set(u, null);
    push(0, u);
  }
  const done = new Set<string>();
  while (heap.length) {
    const [du, u] = pop();
    if (done.has(u)) continue;
    done.add(u);
    yield { uid: u, distance: du, prev };
    for (const e of g.edges[u]) {
      const c = cost(e);
      const nd = mode === 'peak' ? Math.max(du, c) : du + c;
      if (nd < (distMap.get(e.to) ?? Infinity)) {
        distMap.set(e.to, nd);
        prev.set(e.to, e);
        push(nd, e.to);
      }
    }
  }
}

export function dijkstra(g: StateGraph, cost: (e: Edge) => number, mode: 'sum' | 'peak' = 'sum'): { path: Edge[]; start: string } | null {
  const top = new Set(g.topUids);
  for (const { uid, prev } of settled(g, cost, mode)) {
    if (!top.has(uid)) continue;
    const path: Edge[] = [];
    let cur = uid;
    for (let e = prev.get(cur); e; e = prev.get(cur)) {
      path.push(e);
      cur = e.from;
    }
    return { path: path.reverse(), start: cur };
  }
  return null;
}

/** Include every tied prefix through the cheapest finish, even when
 * zero-cost edges lead to more states after the first finish is settled. */
export function optimalPrefixes(g: StateGraph, cost: (e: Edge) => number) {
  const top = new Set(g.topUids), prefix = new Map<string, number>();
  let limit = Infinity;
  for (const { uid, distance } of settled(g, cost, 'sum')) {
    if (distance > limit) break;
    if (top.has(uid)) limit = distance;
    prefix.set(uid, distance);
  }
  return prefix;
}
