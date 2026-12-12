import { bodyDims } from '../body/anthropometry';
import { PoseSearch, type Placement } from '../body/feasibility';
import { makeMaps } from '../body/reachMap';
import { LIMBS, type Ground, type Hold, type RouteFile, type Vec } from '../types';
import { moveFeatures, type Edge } from './moveFeatures';

type Contacts = [number, number, number | Ground, number | Ground];
export type StateNode = Placement & { uid: string; h: Contacts };

export type StateGraph = {
  profileId: string; heightCm: number; ape: number;
  states: Record<string, StateNode>; edges: Record<string, Edge[]>;
  startUids: string[]; topUids: string[];
};

export function contactPoints(holds: Hold[], h: Contacts) {
  return h.map((v, i) => typeof v !== 'number' ? v : i < 2 ? holds[v].handPoint : holds[v].footPoint);
}

export function stateUid(profileId: string, contacts: (string | Ground)[]) {
  return [profileId, ...contacts.map(v => typeof v === 'string' ? v : 'ground:' + v.x)].join('|');
}

export function generateGraph(route: RouteFile, heightCm: number, ape = 1, maps = makeMaps(ape)): StateGraph {
  const d = bodyDims(heightCm, ape);
  const search = new PoseSearch(d, maps);
  const holds = route.holds;
  const profileId = `${route.id}:${heightCm}:${ape.toFixed(2)}`;
  const graph: StateGraph = { profileId, heightCm, ape, states: {}, edges: {}, startUids: [], topUids: [] };
  const hands = holds.flatMap((h, i) => h.usage !== 'foot' && h.shape !== 'foothold' ? [i] : []);
  const feet = holds.flatMap((h, i) => h.usage !== 'hand' ? [i] : []);
  const marked = (flag: 'isTop' | 'isStart') => hands.filter(i => holds[i][flag])
    .sort((a, b) => holds[a].handPoint.x - holds[b].handPoint.x);
  const [lh, rh = lh] = marked('isStart');
  const [goalL, goalR = goalL] = marked('isTop');
  if (lh === undefined || goalL === undefined) throw new Error('Missing start or goal');
  const cache = new Map<string, { node: StateNode; points: Vec[]; options: Placement[] } | null>();
  function state(h: Contacts) {
    if (h[0] === h[2] || h[0] === h[3] || h[1] === h[2] || h[1] === h[3]) return null;
    const uid = stateUid(profileId, h.map(v => typeof v === 'number' ? holds[v].id : v));
    if (cache.has(uid)) return cache.get(uid);
    const points = contactPoints(holds, h);
    const options = search.grid(points);
    const pos = search.best(points, options);
    const entry = pos && { node: { ...pos, h, uid }, points, options };
    cache.set(uid, entry);
    return entry;
  }

  const queue: NonNullable<ReturnType<typeof state>>[] = [];
  const add = (entry: typeof queue[number]) => {
    const { node } = entry;
    if (graph.states[node.uid]) return;
    if (queue.length >= 20000) throw new Error('State limit exceeded. Check foot annotations.');
    graph.states[node.uid] = node;
    graph.edges[node.uid] = [];
    queue.push(entry);
  };
  // Both hands are set. Sample hip-width stances under and slightly to
  // either side of the grips. Only standing on the mat is free.
  const center = (holds[lh].handPoint.x + holds[rh].handPoint.x) / 2;
  const width = Math.min(d.hipW, route.wall.widthCm);
  const onMat = (x: number): Ground => ({ x: Math.min(route.wall.widthCm, Math.round(x * 100) / 100), y: 0 });
  for (const shift of [0, -0.5, 0.5, -1, 1]) {
    const left = Math.max(0, Math.min(route.wall.widthCm - width, center + (shift - 0.5) * width));
    const s = state([lh, rh, onMat(left), onMat(left + width)]);
    if (!s || graph.states[s.node.uid]) continue;
    graph.startUids.push(s.node.uid);
    add(s);
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const { node: from, points } = queue[cursor];
    if (from.h[0] === goalL && from.h[1] === goalR) {
      graph.topUids.push(from.uid);
      continue;
    }
    const grounded = typeof from.h[2] !== 'number' || typeof from.h[3] !== 'number';
    for (let li = 0; li < LIMBS.length; li++) {
      // Plant one foot at a time, keeping both grips and the supporting
      // foot fixed. Once both feet are on the wall no edge leads back down.
      if (grounded && typeof from.h[li] === 'number') continue;
      for (const dest of li < 2 ? hands : feet) {
        if (dest === from.h[li]) continue;
        const next: Contacts = [...from.h];
        next[li] = dest;
        const s = state(next);
        if (!s) continue;
        const t = search.best(s.points, s.options, { li, from, to: s.node });
        if (!t) continue;
        graph.edges[from.uid].push(moveFeatures(d, holds, li, from, s.node, t, points, s.points, t.mobNeed));
        add(s);
      }
    }
  }
  return graph;
}
