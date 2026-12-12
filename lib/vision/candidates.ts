import type { RouteFile, WallHold } from '../types';

/** Geometry in wall coordinates (or photo pixels), with y increasing upwards. */
export type CandidateHold = Pick<WallHold, 'id' | 'center' | 'w' | 'h' | 'color' | 'route'> & {
  shape?: WallHold['shape'];
};
/** All visible rings are in holds. Only the ascending chain is in path. */
type CandidateLine = { color: string; holds: CandidateHold[]; path: CandidateHold[]; partial: boolean };
/** Estimated handholds, left to right. An empty end has insufficient evidence. */
export type RouteCandidate = CandidateLine & { start: CandidateHold[]; finish: CandidateHold[] };
const minHolds = 5;
const minSpan = 0.4;
const minRise = 0.035;
const maxGap = 0.27;

// A different-coloured foot-only point can belong to a second line. Never
// borrow a registered handhold or assume that an unknown assignment is shared.
function sharedFeet(holds: CandidateHold[], routes: RouteFile[]) {
  const colors = new Map(holds.map(h => [h.id, h.color]));
  const shared = new Set<string>();
  for (const route of routes) {
    const hands = new Set(route.holds.filter(h => h.usage !== 'foot').map(h => colors.get(h.sourceId ?? '')));
    if (hands.has(undefined) || !hands.size) continue;
    for (const h of route.holds) {
      if (h.sourceId && h.usage === 'foot' && !hands.has(colors.get(h.sourceId))) shared.add(h.sourceId);
    }
  }
  return shared;
}

// Detections sometimes include both the entire hold and its recessed centre.
// Resolve overlaps before separating registered and unassigned points.
function distinct(holds: CandidateHold[]) {
  const sorted = [...holds].sort((a, b) => Number(!!b.route) - Number(!!a.route)
    || b.w * b.h - a.w * a.h || a.id.localeCompare(b.id));
  const kept: CandidateHold[] = [];
  for (const h of sorted) {
    const duplicate = kept.some(k => Math.abs(h.center.x - k.center.x) < Math.max(h.w, k.w) * 0.25
      && Math.abs(h.center.y - k.center.y) < Math.max(h.h, k.h) * 0.25);
    if (!duplicate) kept.push(h);
  }
  return kept.sort((a, b) => a.center.y - b.center.y || a.center.x - b.center.x);
}

function canLink(dx: number, dy: number) {
  return dy >= minRise && dx <= Math.min(0.20, 1.75 * dy) && Math.hypot(dx, dy) <= maxGap;
}

/** Best ascending chain in a single colour. Distances are fractions of wall
 * height, not reach estimates. Reward coverage and penalize lateral zigzags. */
function bestChain(points: CandidateHold[], height: number) {
  const score = points.map(() => 1);
  const previous = points.map(() => -1);
  let best = -1;
  for (let i = 0; i < points.length; i++) {
    const p = points[i].center;
    for (let j = i - 1; j >= 0; j--) {
      const q = points[j].center;
      const dy = (p.y - q.y) / height;
      if (dy > maxGap) break;
      const dx = Math.abs(p.x - q.x) / height;
      if (!canLink(dx, dy)) continue;
      const next = score[j] + 1 + 5 * dy - 3.5 * dx;
      if (next > score[i]) {
        score[i] = next;
        previous[i] = j;
      }
    }
    if (best !== -1 && score[i] <= score[best]) continue;
    let count = 0, fresh = 0, bottom = p.y;
    for (let j = i; j !== -1; j = previous[j]) {
      count++;
      if (!points[j].route) fresh++;
      bottom = points[j].center.y;
    }
    if (count >= minHolds && fresh >= 3 && p.y - bottom >= height * minSpan) best = i;
  }
  const chain = [];
  for (let i = best; i !== -1; i = previous[i]) chain.push(points[i]);
  return chain.reverse();
}

// Two nearby columns with staggered holds can outscore either one alone.
// Split at a lateral gap only when both sides support independent paths
// over the same vertical range. Keep a single zigzag otherwise.
function separateColumns(path: CandidateHold[], height: number) {
  if (path.length < 2 * minHolds) return path;
  const xs = path.map(h => h.center.x).sort((a, b) => a - b);
  let gap = height * 0.05;
  let cut: number | undefined;
  for (let i = minHolds; i <= xs.length - minHolds; i++) {
    if (xs[i] - xs[i - 1] <= gap) continue;
    gap = xs[i] - xs[i - 1];
    cut = xs[i];
  }
  if (cut === undefined) return path;
  const left = bestChain(path.filter(h => h.center.x < cut), height);
  const right = bestChain(path.filter(h => h.center.x >= cut), height);
  if (!left.length || !right.length) return path;
  const overlap = Math.min(left.at(-1)!.center.y, right.at(-1)!.center.y)
    - Math.max(left[0].center.y, right[0].center.y);
  return overlap >= height * 0.3 ? left : path;
}

// Reserve all independent paths before considering same-level alternatives.
// A wider pair needs support above AND below. Ring these points without
// implying an order between them or pulling the line sideways.
function addAlternatives(routes: CandidateLine[], unused: CandidateHold[], height: number) {
  const remaining = new Set(unused);
  for (const nearbyOnly of [true, false]) {
    for (const h of remaining) {
      let nearest: CandidateLine | undefined;
      let distance = nearbyOnly ? 0.14 : 0.28;
      for (const route of routes) {
        const dx = Math.min(...route.path.map(p => Math.abs(p.center.y - h.center.y) < height * minRise
          ? Math.abs(p.center.x - h.center.x) / height : Infinity));
        if (dx > distance) continue;
        if (!nearbyOnly) {
          const supported = [-1, 1].every(dir => route.holds.some(p => canLink(
            Math.abs(p.center.x - h.center.x) / height, dir * (p.center.y - h.center.y) / height,
          )));
          if (!supported) continue;
        }
        nearest = route;
        distance = dx;
      }
      if (nearest) {
        nearest.holds.push(h);
        remaining.delete(h);
      }
    }
  }
}

// Use the whole wall as the reference, never the span of a possibly clipped
// line. On the sample wall the start band is roughly 68–177 cm above the mat.
function estimateEnds(line: CandidateLine, height: number, floorY: number): RouteCandidate {
  const level = (h: CandidateHold) => (h.center.y - floorY) / height;
  const hands = line.holds.filter(h => h.shape !== 'foothold');
  const starts = hands.filter(h => level(h) >= 0.15 && level(h) <= 0.39);
  const finishes = hands.filter(h => level(h) >= 0.65 && level(h) <= 1);

  function pair(options: CandidateHold[], start: boolean) {
    // Prefer the main path over a neighbouring alternative. A second start
    // can be staggered for small grips. Paired finishes must be side by side.
    const order = start ? 1 : -1;
    const sorted = options.sort((a, b) => order * (a.center.y - b.center.y));
    const anchor = sorted.find(h => line.path.includes(h)) ?? sorted[0];
    if (!anchor) return [];
    const rise = start && anchor.w < height * 0.05 ? 0.125 : minRise;
    const distance = (h: CandidateHold) => Math.hypot(h.center.x - anchor.center.x, h.center.y - anchor.center.y);
    const other = sorted.filter(h => h !== anchor && Math.abs(h.center.y - anchor.center.y) <= rise * height
      && distance(h) <= 0.17 * height).sort((a, b) => distance(a) - distance(b))[0];
    return other ? [anchor, other].sort((a, b) => a.center.x - b.center.x) : [anchor];
  }

  return { ...line, start: pair(starts, true), finish: pair(finishes, false) };
}

/** Extract independent paths, including multiple paths of the same colour.
 * A suggestion has no confirmed grade, start, finish or hand/foot assignments. */
export function findRouteCandidates(holds: CandidateHold[], height: number, routes: RouteFile[] = [], floorY = 0): RouteCandidate[] {
  if (!(height > 0)) return [];
  const shared = sharedFeet(holds, routes);
  const groups = new Map<string, CandidateHold[]>();
  for (const h of holds) {
    if (h.w <= 0 || h.h <= 0) continue;
    // A thin strip straddling the upper boundary is often the panel edge.
    if (h.w >= 3 * h.h && h.center.y + h.h / 2 >= floorY + height) continue;
    const color = h.color.trim().toLowerCase().replace(/^gray$/, 'grey');
    if (!color || color === 'unknown') continue;
    const group = groups.get(color) ?? [];
    group.push(h);
    groups.set(color, group);
  }
  const candidates: RouteCandidate[] = [];
  for (const [color, group] of groups) {
    if (group.length < minHolds || group.length > 512) continue;
    let points = distinct(group).filter(h => !h.route || shared.has(h.id));
    const paths: CandidateLine[] = [];
    while (points.length >= minHolds) {
      const path = separateColumns(bestChain(points, height), height);
      if (!path.length) break;
      const span = path[path.length - 1].center.y - path[0].center.y;
      paths.push({ color, holds: [...path], path, partial: span < height * 0.65 });
      const used = new Set(path);
      points = points.filter(h => !used.has(h));
    }
    addAlternatives(paths, points, height);
    for (const line of paths) {
      if (line.holds.filter(h => !h.route).length >= 4) candidates.push(estimateEnds(line, height, floorY));
    }
  }
  return candidates.sort((a, b) => Number(a.partial) - Number(b.partial) || b.holds.length - a.holds.length
    || a.holds[0].center.x - b.holds[0].center.x || a.color.localeCompare(b.color));
}
