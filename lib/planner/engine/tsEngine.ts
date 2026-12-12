import type { StateGraph } from '../stateGen';
import type { Edge } from '../moveFeatures';

/** Path extension is monotone for both nonnegative sums and bottlenecks. */
export function dijkstra(g: StateGraph, cost: (e: Edge) => number, mode: 'sum' | 'peak' = 'sum'): { path: Edge[]; start: string } | null {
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
  const top = new Set(g.topUids);
  while (heap.length) {
    const [du, u] = pop();
    if (done.has(u)) continue;
    done.add(u);
    if (top.has(u)) {
      const path: Edge[] = [];
      let cur: string = u;
      for (;;) {
        const e = prev.get(cur);
        if (!e) break;
        path.unshift(e);
        cur = e.from;
      }
      return { path, start: cur };
    }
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
  return null;
}
