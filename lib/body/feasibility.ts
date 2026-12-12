import { LIMBS, type Vec } from '../types';
import { jointOf, type BodyDims } from './anthropometry';
import { interpolateHip, REACH_MS, samples, SETTLE_MS, SHIFT_MS, type BodyPosition } from './motion';
import { kneesFit, solveLimb, straddlesHips, type StrainJoint } from './limb';
import { DEPTHS, makeMaps } from './reachMap';

export type Placement = {
  hip: Vec; hipZ: number; mobNeed: number; strain: number; strainJoint: StrainJoint;
  ratios: number[]; score: number;
};
export const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const hipOut = (d: BodyDims, z: number) => Math.max(0, Math.min(1, (z / d.H - 0.11) / 0.13));
const better = (a: Placement, b: Placement | null) =>
  !b || a.mobNeed < b.mobNeed || (a.mobNeed === b.mobNeed && a.score < b.score);

/** Wall-plane balance target. The loaded foot carries most of the weight
 * when stepping. When reaching, use the diagonal from the remaining hand. */
function supportX(points: Vec[], li: number) {
  const [lh, rh, lf, rf] = points;
  if (li >= 2) return 0.78 * (li === 2 ? rf : lf).x + 0.11 * (lh.x + rh.x);
  const hand = li === 0 ? rh : lh;
  const foot = li === 0 ? lf : rf;
  return 0.4 * hand.x + 0.4 * foot.x + 0.1 * (lf.x + rf.x);
}

export class PoseSearch {
  private readonly roots;
  private readonly levels;
  constructor(readonly d: BodyDims, maps: ReturnType<typeof makeMaps>) {
    this.roots = LIMBS.map(l => jointOf(l, { x: 0, y: 0 }, d));
    this.levels = maps.map(({ arm, leg }, i) => {
      const z = DEPTHS[i] * d.H;
      const legMax = 0.95 * Math.sqrt(d.leg ** 2 - z ** 2);
      return { z, max: [d.armMax, d.armMax, legMax, legMax], maps: [arm, arm, leg, leg] };
    });
  }

  private check(points: Vec[], hip: Vec, level: number, exact: boolean): Placement | null {
    const { d } = this;
    const [lh, rh, lf, rf] = points;
    const highHand = Math.max(lh.y, rh.y) - hip.y;
    if (lf.x === rf.x && lf.y === rf.y && hip.y - lf.y < 0.12 * d.H) return null;
    if (highHand < 0.1 * d.H || Math.max(lf.y, rf.y) >= hip.y + d.torso) return null;
    const { z, max, maps } = this.levels[level];
    const ratios = [];
    // A long arm pointing down used to score like a long arm overhead.
    // Keep the pelvis under the grips and between the feet where possible.
    const balance = (0.3 * (lf.x + rf.x) + 0.2 * (lh.x + rh.x) - hip.x) / d.hipW;
    const clearance = (hip.y - Math.min(lf.y, rf.y)) / d.leg;
    let mobNeed = 0.8, strain = -1, score = 0.5 * hipOut(d, z) + 2 * balance ** 2
      + 10 * Math.max(0, 0.55 - clearance) ** 2
      + 3 * Math.max(0, 1.4 - highHand / d.torso) ** 2
      + Math.max(0, 0.65 - (Math.min(lh.y, rh.y) - hip.y) / d.torso) ** 2;
    let strainJoint: StrainJoint = 'hip';
    const wide = straddlesHips(d, hip.x, lf, rf);
    let rightKnee = 0;
    for (let i = 3; i >= 0; i--) {
      const dx = points[i].x - hip.x - this.roots[i].x, dy = points[i].y - hip.y - this.roots[i].y;
      const r2 = (dx * dx + dy * dy) / (max[i] * max[i]);
      if (r2 > 1) return null;
      const cell = exact ? solveLimb(d, LIMBS[i], hip, z, points[i])
        : maps[i].lookup((i % 2 ? dx : -dx) * 100 / d.H, dy * 100 / d.H);
      if (!cell) return null;
      if (wide && i >= 2) {
        // The grid stores outward offsets from the pelvis in % of height.
        const offset = 'joint' in cell ? (i === 3 ? 1 : -1) * (cell.joint.x - hip.x) : cell.jointX * d.H / 100;
        if (i === 3) rightKnee = offset;
        else if (!kneesFit(d, rf.x - lf.x, offset, rightKnee)) return null;
      }
      ratios[i] = Math.sqrt(r2);
      mobNeed = Math.max(mobNeed, cell.mobNeed);
      if (cell.strain > strain) {
        strain = cell.strain;
        strainJoint = cell.strainJoint;
      }
      score += cell.strain + (i < 2 ? 2 * Math.max(0, 0.85 - ratios[i]) ** 2 : 0);
    }
    return { hip, hipZ: z, mobNeed, strain, strainJoint, ratios, score };
  }

  /** Exact pass for a chosen path. The graph's one pose per contact set
   * favours low mobility, while here the actual climber's limit is known. */
  settle(points: Vec[], touch: BodyPosition, rest: BodyPosition, load: BodyPosition | undefined,
    mobility: number, transfer: boolean, approaches: BodyPosition[] = []) {
    const d = this.d;
    const height = Math.max(points[0].y, points[1].y);
    const options: { hip: Vec; level: number; cost: number }[] = [];
    // Every point on a circle about a grip, offset by the shoulder,
    // has the same arm extension. Include the inside of the reach disk
    // for the opposite arm and apply exact joint checks in score order.
    const centers = points.slice(0, 2).map((p, i) =>
      ({ x: p.x - this.roots[i].x, y: p.y - d.torso }));
    const consider = (hip: Vec) => {
      const { x, y } = hip;
      if (height - y < .1 * d.H) return;
      if (transfer && load && Math.abs(touch.hip.x - load.hip.x) >= 0.045 * d.H &&
        (x - touch.hip.x) * (x - load.hip.x) >= 0) return;
      let cost = 0.22 * (distance(hip, rest.hip) / d.armMax) ** 2
        + 0.70 * ((distance(hip, load?.hip ?? rest.hip) / d.armMax) ** 2 +
          (distance(hip, approaches.length ? rest.hip : touch.hip) / d.armMax) ** 2);
      for (const c of centers) {
        const r = distance(hip, c) / d.armMax;
        if (r > 1) return;
        const below = Math.max(0, y - c.y) / d.torso;
        cost += 0.55 * below ** 2 + 2 * Math.max(0, .85 - r) ** 2
          - Math.min(1, Math.max(0, (r - .75) / .07));
      }
      for (let level = 0; level < this.levels.length; level++) {
        const { z, max } = this.levels[level];
        if ([2, 3].some(i => Math.hypot(x + this.roots[i].x - points[i].x, y - points[i].y) > max[i])) break;
        options.push({ hip, level, cost: cost + 0.06 * hipOut(d, z) });
      }
    };
    consider(rest.hip);
    for (const c of centers) for (const r of [.85, .81, .89, .94, .99]) {
      for (let deg = 0; deg < 360; deg += 2) {
        const angle = deg * Math.PI / 180;
        consider({ x: c.x + d.armMax * r * Math.cos(angle), y: c.y + d.armMax * r * Math.sin(angle) });
      }
    }
    options.sort((a, b) => a.cost - b.cost);
    let best: Placement | undefined;
    for (const { hip, level, cost } of options) {
      if (best && best.score <= cost) break;
      const p = this.check(points, hip, level, true);
      if (!p || p.mobNeed > mobility || p.strain >= 0.8) continue;
      const score = cost + .12 * p.strain;
      if (best && best.score <= score) continue;
      const settle = checkSegment(d, points, touch, p, SETTLE_MS, p.mobNeed);
      if (!settle || settle > mobility) continue;
      const need = load ? checkSegment(d, points, p, load, SHIFT_MS, settle) : settle;
      if (!need || need > mobility) continue;
      // The ready stance must be reachable from every legal mounting
      // sequence, even if its final toe arrives from the opposite side.
      if (approaches.some(a => (checkSegment(d, points, a, p, SETTLE_MS, need) ?? Infinity) > mobility)) continue;
      best = { ...p, score, mobNeed: need };
    }
    return best;
  }

  /** Store the coarse grid once per destination, reused by every incoming move. */
  grid(points: Vec[]) {
    if (points[0].x - points[1].x > 0.3 * this.d.shoulderW || points[2].x - points[3].x > 5) return [];
    const options: Placement[] = [];
    const scan = (step: number) => this.levels.forEach(({ max }, level) => {
      let x0 = -Infinity, x1 = Infinity, y0 = -Infinity, y1 = Infinity;
      for (let i = 0; i < 4; i++) {
        const x = points[i].x - this.roots[i].x, y = points[i].y - this.roots[i].y;
        x0 = Math.max(x0, x - max[i]);
        x1 = Math.min(x1, x + max[i]);
        y0 = Math.max(y0, y - max[i]);
        y1 = Math.min(y1, y + max[i]);
      }
      for (let x = Math.ceil(x0); x <= x1; x += step) {
        for (let y = Math.ceil(y0); y <= y1; y += step) {
          const point = this.check(points, { x, y }, level, false);
          if (point) options.push(point);
        }
      }
    });
    scan(4);
    // A narrow feasible region (especially a matched finish) can fall between grid lines.
    if (!options.length) scan(1);
    return options;
  }

  best(points: Vec[], options: Placement[], move?: { li: number; from: Placement; to: Placement }) {
    const support = points.filter((_, i) => i !== move?.li).map(p => p.x);
    const left = Math.min(...support) - 10, right = Math.max(...support) + 10;
    const target = move ? supportX(points, move.li) : 0;
    // Rise on the supporting leg as a high step approaches. Otherwise the
    // landing knee folds under the torso before the foot can take weight.
    const touchY = move ? Math.max(move.li >= 2 ? points[move.li].y + 0.16 * this.d.H : -Infinity,
      move.to.hip.y - Math.min(0.06 * this.d.H, Math.max(0, move.to.hip.y - move.from.hip.y) * 0.55)) : 0;
    const allowed = ({ x, y }: Vec) => !move || (x >= left && x <= right &&
      (move.li < 2 || points[move.li].y - y <= 0.5 * this.d.leg));
    const rank = (p: Placement) => move
      ? { ...p, score: p.score + 3 * ((p.hip.x - target) / this.d.hipW) ** 2
        + ((p.hip.y - touchY) / (0.1 * this.d.H)) ** 2
        + 80 * Math.max(0, p.ratios[move.li] - 0.8) ** 2
        + 0.01 * (distance(move.from.hip, p.hip) + distance(move.to.hip, p.hip)) } : p;
    let best: Placement | null = null;
    for (const p of options) {
      if (!allowed(p.hip)) continue;
      const candidate = rank(p);
      if (better(candidate, best)) best = candidate;
    }
    if (!best) return null;
    const { x, y } = best.hip;
    const level = this.levels.findIndex(l => l.z === best!.hipZ);
    best = null;
    for (let i = x - 4; i <= x + 4; i++) {
      for (let j = y - 4; j <= y + 4; j++) {
        const hip = { x: i, y: j };
        if (!allowed(hip)) continue;
        const candidate = this.check(points, hip, level, false);
        if (!candidate || !better(rank(candidate), best)) continue;
        const exact = this.check(points, hip, level, true);
        if (exact && better(rank(exact), best)) best = rank(exact);
      }
    }
    if (!move || !best) return best;
    // A reachable endpoint can have a hole on the path to it. Check other
    // stable placements before ruling out the entire move.
    const need = (p: Placement) => transitionMobility(this.d, points, move.li, move.from, p, move.to);
    const direct = need(best);
    const minNeed = Math.max(move.from.mobNeed, move.to.mobNeed, best.mobNeed);
    if (direct && direct <= minNeed) return { ...best, mobNeed: direct };
    const alternatives = [move.to, ...options].filter(p => allowed(p.hip)).map(rank)
      .sort((a, b) => a.mobNeed - b.mobNeed || a.score - b.score);
    let usable = direct ? { ...best, mobNeed: direct } : null;
    for (const candidate of alternatives) {
      if (usable && candidate.mobNeed >= usable.mobNeed) break;
      const exact = this.check(points, candidate.hip, this.levels.findIndex(l => l.z === candidate.hipZ), true);
      if (!exact) continue;
      const mobNeed = need(exact);
      if (mobNeed && (!usable || mobNeed < usable.mobNeed)) usable = { ...exact, mobNeed };
      if (mobNeed && mobNeed <= minNeed) break;
    }
    return usable;
  }
}

/** The movement graph checks the direct transfer. Its endpoints are already
 * checked by PoseSearch. A planted foot stays in contact for the entire settle. */
export function transitionMobility(d: BodyDims, points: Vec[], li: number, start: Placement, t: Placement, end: Placement) {
  const need = Math.max(start.mobNeed, t.mobNeed, end.mobNeed);
  const reach = checkSegment(d, points, start, t, REACH_MS, need, li);
  return reach && checkSegment(d, points, t, end, SETTLE_MS, reach);
}

function checkSegment(d: BodyDims, points: Vec[], a: BodyPosition, b: BodyPosition,
  duration: number, need: number, free = -1, includeEnd = false) {
  const length = Math.hypot(a.hip.x - b.hip.x, a.hip.y - b.hip.y, a.hipZ - b.hipZ);
  if (!length) return need;
  const path = samples(Math.max(4, Math.ceil(length / 3)), duration);
  const footSpan = points[3].x - points[2].x;
  if (includeEnd) path.add(1);
  for (const u of path) {
    const { hip, hipZ } = interpolateHip(a, b, u);
    const checkKnees = free < 2 && straddlesHips(d, hip.x, points[2], points[3]);
    let leftKnee = 0;
    for (let i = 0; i < 4; i++) {
      if (free === i) continue;
      // A first feasible swivel is insufficient when both legs carry weight.
      const s = solveLimb(d, LIMBS[i], hip, hipZ, points[i], 1.2, undefined, checkKnees && i >= 2 ? undefined : need);
      if (!s) return null;
      if (i === 2) leftKnee = hip.x - s.joint.x;
      if (i === 3 && checkKnees && !kneesFit(d, footSpan, leftKnee, s.joint.x - hip.x)) return null;
      need = Math.max(need, s.mobNeed);
    }
  }
  return need;
}

/** Refine only selected moves. Keep all four contacts while loading the
 * support side, then check the new three-contact path to first touch. */
export function prepareMove(d: BodyDims, points: Vec[], li: number, start: BodyPosition,
  touch: BodyPosition, need: number, mobility: number) {
  const target = supportX(points, li);
  const range = 0.12 * d.H;
  const dx = Math.max(-range, Math.min(range, target - start.hip.x));
  const rise = li >= 2 ? 0.15 * d.H : range;
  const dy = Math.max(-range, Math.min(rise, (touch.hip.y - start.hip.y) * 0.55));
  const dz = (touch.hipZ - start.hipZ) * 0.5;
  // On a high step there may be room to stand up before travelling sideways.
  // Try those heights independently of how much lateral shift fits.
  for (let scale = 1; scale >= 0; scale -= 0.125) {
    for (const y of [dy, dy / 2, 0, -0.01 * d.H, -0.035 * d.H, 0.035 * d.H]) {
      const load = { hip: { x: start.hip.x + scale * dx, y: start.hip.y + y },
        hipZ: start.hipZ + scale * dz };
      if (Math.max(points[0].y, points[1].y) - load.hip.y < 0.1 * d.H) continue;
      const shift = checkSegment(d, points, start, load, SHIFT_MS, need, -1, true);
      if (!shift || shift > mobility) continue;
      const reach = checkSegment(d, points, load, touch, REACH_MS, shift, li);
      if (reach && reach <= mobility) return { load, mobNeed: reach };
    }
  }
  return { load: { hip: start.hip, hipZ: start.hipZ }, mobNeed: need };
}

/** Between two steps, move directly from toe contact toward the next
 * supporting side instead of returning to a generic centred stance.
 * Keep the original two segments when that shortcut exceeds joint limits. */
export function transferWeight(d: BodyDims, points: Vec[], touch: BodyPosition,
  load: BodyPosition, mobility: number) {
  const rest = interpolateHip(touch, load, SETTLE_MS / (SETTLE_MS + SHIFT_MS));
  const settle = checkSegment(d, points, touch, rest, SETTLE_MS, 0.8, -1, true);
  if (!settle || settle > mobility) return;
  const shift = checkSegment(d, points, rest, load, SHIFT_MS, settle);
  if (shift && shift <= mobility) return { rest, mobNeed: shift };
}
