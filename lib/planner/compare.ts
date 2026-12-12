import { directMove } from './directMove';
import { firstDivergence } from './steps';
import type { StateGraph } from './stateGen';
import { LIMBS, type Beta, type RouteFile, type Step } from '../types';

/** Per-side indices of the next moves from identical wall contacts. */
export type SharedSplit = { a: number; b: number };

function contacts(step: Step) {
  const ids = LIMBS.map(l => step.before.holds[l]);
  return ids.every(id => typeof id === 'string') ? JSON.stringify(ids) : null;
}

/** Find a second decision point without changing either planned path.
 * Prefer a long hand reach opposite an upward foot move. Reachability of
 * an unchosen move is deliberately not inferred from the selected path. */
export function sharedSplit(route: RouteFile, a: Beta | null, b: Beta | null, split: number | null): SharedSplit | null {
  if (!a || !b || split === null || a.routeId !== b.routeId || a.heightCm === b.heightCm) return null;
  const taller = a.heightCm > b.heightCm ? a : b;
  const shorter = taller === a ? b : a;
  const middle = (beta: Beta) => beta.steps.filter(s => s.index > split && s.to && s.movingLimb
    && (s.index - 1) / (beta.steps.length - 1) >= 0.2 && (s.index - 1) / (beta.steps.length - 1) <= 0.8);
  const shorterMoves = new Map<string, Step>();
  for (const s of middle(shorter)) {
    const key = contacts(s);
    if (key) shorterMoves.set(key, s);
  }
  const footY = (id: string | null) => route.holds.find(h => h.id === id)?.footPoint.y;
  let best: SharedSplit | null = null;
  let bestScore = -Infinity;
  for (const t of middle(taller)) {
    if (t.movingLimb !== 'LH' && t.movingLimb !== 'RH') continue;
    const s = shorterMoves.get(contacts(t) ?? '');
    if (!s || s.movingLimb === t.movingLimb && s.to === t.to) continue;
    const from = footY(s.from), to = footY(s.to);
    const stepUp = (s.movingLimb === 'LF' || s.movingLimb === 'RF') && from !== undefined && to !== undefined && to > from;
    const score = (t.reachRatio >= 0.85 ? 4 : 0) + (stepUp ? 2 : 0) + t.reachRatio;
    if (score > bestScore) {
      bestScore = score;
      best = taller === a ? { a: t.index, b: s.index } : { a: s.index, b: t.index };
    }
  }
  return best;
}

/** Insert waiting slots for the climber that reaches the shared pose first.
 * The first split, ground entries and original numbered steps stay intact. */
export function comparisonClock(a: Beta | null, b: Beta | null, shared: SharedSplit | null) {
  const marker = shared && Math.max(shared.a, shared.b);
  const offset = (side: keyof SharedSplit) => shared && marker !== null ? marker - shared[side] : 0;
  const total = Math.max((a?.steps.length ?? 0) + offset('a'), (b?.steps.length ?? 0) + offset('b'));
  const position = (side: keyof SharedSplit, slot: number) => {
    const beta = side === 'a' ? a : b;
    if (!beta) return { index: 0, waiting: true };
    const first = beta.entry[0]?.index ?? 0, last = beta.steps.length - 1;
    if (shared && marker !== null && slot >= shared[side] && slot < marker) {
      return { index: shared[side] - 1, waiting: true };
    }
    const i = marker !== null && slot >= marker ? slot - offset(side) : slot;
    return { index: Math.max(first, Math.min(last, i)), waiting: i < first || i > last };
  };
  return { marker, total, position };
}

type PlannedSide = { beta: Beta | null; graph: StateGraph };

export function comparisonResult(route: RouteFile, first: PlannedSide, second: PlannedSide) {
  const h1 = first.graph.heightCm, h2 = second.graph.heightCm;
  const a = first.beta, b = second.beta;
  const split = a && b ? firstDivergence(a, b) : null;
  const shared = sharedSplit(route, a, b, split);
  const tallMove = shared && (h1 > h2 ? a?.steps[shared.a] : b?.steps[shared.b]);
  const shorterGraph = h1 < h2 ? first.graph : second.graph;
  const blocked = tallMove?.to && directMove(shorterGraph, tallMove, 1) === false
    ? { height: shorterGraph.heightCm, hold: tallMove.to } : null;
  return { a, b, split, shared, blocked };
}
