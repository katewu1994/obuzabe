import { z } from 'zod';
import { bodyDims } from '../body/anthropometry';
import { armExtension } from '../body/extension';
import { stateUid, type StateGraph } from '../planner/stateGen';
import type { Edge } from '../planner/moveFeatures';
import { comparePlans } from '../planner/stability';
import { fatigue } from '../planner/fatigue';
import { LIMBS, type Beta, type Pose, type RouteFile, type Step, type Vec } from '../types';
import { readBytes } from './http';
import { backoff, type Budget } from './limits';

const point = (v: Vec) => [v.x, v.y] as const;
type Hip = Pick<Pose, 'hip' | 'hipZ'>;
const hip = (v: Hip) => [v.hip.x, v.hip.y, v.hipZ] as const;
const position = z.tuple([z.number(), z.number(), z.number()]);
const share = z.number().min(0).max(1);
const angle = z.number().min(0).max(180);
const solution = z.strictObject({
  cost: z.number().min(0).max(1000),
  improvement: share,
  moves: z.array(z.strictObject({
    load: position, touch: position, end: position,
    loads: z.tuple([share, share, share, share]),
    angles: z.tuple([angle, angle, angle, angle]),
  })).min(1).max(80),
});
const response = z.strictObject({
  version: z.literal(1), candidates: z.array(solution.nullable()).min(1).max(3),
});

function moves(b: Beta) {
  return [...b.entry.slice(1), ...b.steps.slice(1)];
}

/** Only geometry crosses the service boundary. No identifiers, photos,
 * coaching text, credentials for other services or training history. */
export function motionInput(route: RouteFile, beta: Beta) {
  const start = beta.entry[0].after;
  const contacts = LIMBS.map((l, i) => {
    const id = start.holds[l];
    if (typeof id !== 'string') return point(id);
    const h = route.holds.find(v => v.id === id)!;
    return point(i < 2 ? h.handPoint : h.footPoint);
  });
  return {
    start: hip(start), contacts, mobilityLimit: beta.metrics.mobNeed,
    moves: moves(beta).map(s => {
      const limb = LIMBS.indexOf(s.movingLimb!);
      const hold = route.holds.find(v => v.id === s.to)!;
      return {
        limb, target: point(limb < 2 ? hold.handPoint : hold.footPoint),
        load: hip(s.load ?? s.before), touch: hip({ hip: s.transitionHip!, hipZ: s.transitionHipZ! }),
        end: hip(s.after),
      };
    }),
  };
}

function updated([x, y, z]: number[], original: Hip, height: number): Hip {
  if (z < height * .11 - 1e-6 || z > height * .24 + 1e-6 ||
    Math.max(Math.abs(x - original.hip.x), Math.abs(y - original.hip.y),
      Math.abs(z - original.hipZ)) > .05 * height + 1e-6) throw Error('motion_range');
  return { hip: { x, y }, hipZ: z };
}

function applySolution(seed: Beta, result: z.infer<typeof solution>) {
  // Rebuild a continuous timeline without changing the graph's chosen
  // anchors, contact reach, training signatures, entry or move numbering.
  const beta = structuredClone(seed);
  const path = moves(beta);
  if (path.length !== result.moves.length) throw Error('motion_count');
  let previous = beta.entry[0].after;
  for (const [i, step] of path.entries()) {
    const { load, touch, end, loads, angles } = result.moves[i];
    if (loads[LIMBS.indexOf(step.movingLimb!)] > 1e-6 ||
      Math.abs(loads.reduce((a, b) => a + b, 0) - 1) > 1e-6 ||
      Math.abs(touch[0] - step.transitionHip!.x) > 1e-6 ||
      Math.abs(touch[1] - step.transitionHip!.y) > 1e-6 ||
      Math.abs(touch[2] - step.transitionHipZ!) > 1e-6) throw Error('motion_contact');
    step.load = updated(load, step.load ?? step.before, beta.heightCm);
    step.before = previous;
    step.after = { ...step.after, ...updated(end, step.after, beta.heightCm) };
    previous = step.after;
    step.motion = { loads, angles };
  }
  const start = beta.entry.at(-1)!.after;
  beta.steps[0].before = beta.steps[0].after = start;
  beta.motion = { cost: result.cost, improvement: result.improvement };
  // Only compare within the minimax band already allowed by the graph.
  // Use average exposure plus the hardest loaded lock, independent of length.
  beta.totalCost += 2 * result.cost + Math.max(...path.map(loadedBend));
  return beta;
}

function loadedBend(step: Step) {
  const { loads, angles } = step.motion!;
  return [0, 1].reduce((sum, i) =>
    sum + loads[i] * Math.max(0, (angles[i] - 80) / 60) ** 2, 0);
}

/** Penalize only the exact four-contact transition on a subsequent search
 * of this graph. A similar grip in a different stance can be much easier. */
export function motionFeedback(graph: StateGraph, beta: Beta) {
  const penalties = new Map<Edge, number>();
  const key = (p: Pose) => stateUid(graph.profileId, LIMBS.map(l => p.holds[l]));
  for (const step of moves(beta)) {
    const to = key(step.after);
    const edge = graph.edges[key(step.before)]?.find(e => e.to === to);
    if (edge) penalties.set(edge, 2 * loadedBend(step));
  }
  return penalties;
}

function serviceUrl(base: string, token: string) {
  const url = new URL(base);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
    (!local && !token) || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw Error('motion_config');
  }
  url.pathname = url.pathname.replace(/\/$/, '') + '/v1/solve';
  return url;
}

export async function refineMotion(base: string, route: RouteFile, graph: StateGraph, betas: Beta[],
  mobility: number, budget: Budget) {
  const token = process.env.MOTION_SERVICE_TOKEN?.trim() ?? '';
  const url = serviceUrl(base, token);
  const payload = JSON.stringify({ version: 1, heightCm: graph.heightCm, ape: graph.ape, mobility,
    candidates: betas.map(beta => motionInput(route, beta)) });
  if (Buffer.byteLength(payload) > 128 * 1024) throw Error('motion_size');
  budget.take('motion');
  const res = await fetch(url, {
    method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: payload, signal: AbortSignal.any([budget.signal, AbortSignal.timeout(4000)]),
  });
  if (res.status === 429) backoff('motion', res.headers.get('retry-after'));
  if (!res.ok || !res.headers.get('content-type')?.startsWith('application/json')) {
    await res.body?.cancel();
    throw Error('motion_unavailable');
  }
  const data = response.parse(JSON.parse((await readBytes(res, 256 * 1024)).toString('utf8')));
  if (data.candidates.length !== betas.length) throw Error('motion_count');
  // An explicitly infeasible candidate is never silently restored as feasible.
  const dims = bodyDims(graph.heightCm, graph.ape);
  const solved = data.candidates.flatMap((item, i) => {
    if (!item) return [];
    const b = applySolution(betas[i], item);
    b.metrics.armExtension = armExtension(route, dims, b.steps).median;
    const path = moves(b);
    const effort = fatigue(path, armExtension(route, dims, path).ratios);
    b.totalCost += effort.cost - b.metrics.fatigue.cost;
    b.metrics.fatigue = effort;
    return [b];
  });
  return solved.sort(comparePlans);
}
