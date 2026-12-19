import { expect, it } from 'vitest';
import { bodyDims } from '@/lib/body/anthropometry';
import { edgeCost, goalWeights } from '@/lib/planner/cost';
import { dijkstra } from '@/lib/planner/engine/tsEngine';
import { coordination, gripCost, type Edge } from '@/lib/planner/moveFeatures';
import { dir8, holdType, matchMemory, reachBucket, similar } from '@/lib/planner/signature';
import type { StateGraph } from '@/lib/planner/stateGen';
import { emptyMemory } from '@/lib/server/memoryModel';
import { DEFAULT_WEIGHTS, type MemoryEntry } from '@/lib/types';
import { ROUTES } from '@/lib/wall';

it('uses the documented bucket boundaries, orientation, mirror and unknown shape weights', () => {
  expect([0.699, 0.7, 0.849, 0.85].map(reachBucket)).toEqual(['<0.7', '0.7-0.85', '0.7-0.85', '0.85+']);
  expect(dir8({ x: 0, y: 0 }, { x: -1, y: 1 })).toBe('up-left');
  expect(holdType({ shape: 'jug', grip: 'sidepull' })).toBe('sidepull');
  const a = 'LH|up-left|0.7-0.85|jug';
  const unknown = 'LH|up-left|0.7-0.85|unknown';
  expect(similar(a)).toEqual({ [a]: 1, [unknown]: 0.5, 'RH|up-right|0.7-0.85|jug': 0.5,
    'LH|up|0.7-0.85|jug': 0.5, 'LH|left|0.7-0.85|jug': 0.5,
    'LH|up-left|<0.7|jug': 0.5, 'LH|up-left|0.85+|jug': 0.5 });
  expect(similar(unknown)[a]).toBe(0.5);
});

it('finds all matching numbered moves and ranks memories by exactness, count and original order', () => {
  const entry = (signature: string, times: number): MemoryEntry => ({
    signature, times, reasons: ['fear'], routes: ['ruby'], lastStep: 3, lastHoldId: 'R04', mode: null,
  });
  const unrelated = entry('LH|up|<0.7|jug', 10);
  const nearby = entry('RF|up|<0.7|pocket', 5);
  const exact = entry('RF|up-left|<0.7|pocket', 1);
  const other = entry('RF|left|<0.7|pocket', 1);
  const steps = [
    { index: -1, signature: unrelated.signature }, { index: 0, signature: nearby.signature },
    { index: 1, signature: null }, { index: 3, signature: exact.signature },
    { index: 4, signature: 'LF|up-right|<0.7|pocket' }, { index: 8, signature: other.signature },
  ];
  expect(matchMemory([unrelated], steps)).toBeUndefined();
  expect(matchMemory([unrelated, nearby], steps)).toEqual({ entry: nearby, steps: [3] });
  expect(matchMemory([unrelated, nearby, exact, other], steps)).toEqual({ entry: exact, steps: [3, 4, 8] });
  const frequent = { ...other, times: 2 };
  expect(matchMemory([exact, frequent], steps)).toEqual({ entry: frequent, steps: [3, 8] });
});

it('maps each goal once and keeps default weights unchanged', () => {
  const w = goalWeights(['stable', 'fewerSteps', 'goodHolds', 'stable', 'lowerFeet', 'fewerMatches', 'closerReach']);
  expect(w).toEqual({ ...DEFAULT_WEIGHTS, step: 2, reach: 2, match: 0.6, grip: 2, highFoot: 1, barn: 3, lock: 1.6, strain: 2 });
  expect(goalWeights([]).barn).toBe(1.5);
});

it('applies grip size, load direction and sloper penalties for hands', () => {
  const h = { ...ROUTES.coral.holds[0], handPoint: { x: 0, y: 0 }, center: { x: 0, y: 0 }, shape: 'sloper' as const,
    loadDir: 270, w: 10, h: 5 };
  expect(gripCost(h, true, { x: 0, y: -10 })).toBeCloseTo(0.75);
  expect(gripCost(h, true, { x: 0, y: 10 })).toBeCloseTo(0.75 * 1.8 * 1.3);
  expect(gripCost({ ...h, w: 1, h: 1, loadDir: null }, true, { x: 0, y: 10 })).toBeCloseTo(0.75 * 1.6 * 1.4 * 1.3);
  expect(gripCost(h, false, { x: 0, y: 10 })).toBeCloseTo(0.55);
});

it('distinguishes diagonal and same-side supports, lock-offs and wide feet', () => {
  const d = bodyDims(162), hip = { x: 0, y: 0 };
  const points = [{ x: -30, y: 90 }, { x: d.shoulderW / 2, y: d.torso }, { x: 1, y: -10 }, { x: 20, y: -10 }];
  const result = () => coordination(d, 0, hip, points, points);
  expect(result()).toMatchObject({ barnDoor: 1, lockOff: 1 });
  points[2].x = -0.125 * d.leg;
  expect(result().barnDoor).toBeCloseTo(0.5);
  points[2].x = -0.25 * d.leg;
  points[1].y += d.armMax * 0.5;
  expect(result()).toMatchObject({ barnDoor: 0, lockOff: 0 });
  expect(result().stanceWidth).toBeCloseTo((20 + 0.25 * d.leg) / d.hipW);
});

it('keeps hard exclusions ahead of practice discounts in the cost formula', () => {
  const e = { reachRatio: 0.8, reachKey: 'LH:up', mobNeed: 1, footRaise: 0.2, hipShift: 0.3, isMatch: true,
    gripShape: 'jug', gripCost: 0.1, signature: 'test', crossed: true, barnDoor: 0.4, lockOff: 0.2, stanceWidth: 3,
    strain: 0.1, hipOut: 0.5, eps: 1e-8, li: 0, releaseGap: 0,
    supportGrips: [{ shape: 'jug', cost: 0.1 }] } as Edge;
  const ctx = { personal: { ...emptyMemory().personal, fear: 1.5, gripMult: { jug: 2 } }, w: DEFAULT_WEIGHTS,
    avoid: { test: 0.5 }, practice: { test: 1 } };
  const effort = 0.15 + 0.4 + 0.3 + 0.15 + 0.2 + 0.5 + 0.6 + 0.16 + 0.3 + 0.1 + 0.25 + 3;
  const load = [0.1 / 0.22, 0.4 / 0.8, 0.9, 0.1 / 0.8, 0.2 / 0.5, 0.2 / 0.9, 0.2 / 0.4];
  const exposure = load.reduce((sum, x) => sum + x ** 4, 0) + (0.5 * load[0]) ** 2;
  const discomfort = 0.5 * DEFAULT_WEIGHTS.barn * 0.5 ** 2;
  expect(edgeCost(e, ctx)).toBeCloseTo(2 * exposure + discomfort + effort * 0.3 + 1e-8, 10);
  for (const patch of [{ reachRatio: 1.001 }, { mobNeed: 1.2 }, { footRaise: 0.401 }])
    expect(edgeCost({ ...e, ...patch }, ctx)).toBe(Infinity);
  ctx.personal.reachMult['LH:up'] = 0.8;
  expect(edgeCost({ ...e, reachRatio: 0.81 }, ctx)).toBe(Infinity);
});

it('finds a cheaper indirect path and respects blocked edges', () => {
  const edge = (from: string, to: string, cost: number) => ({ from, to, eps: cost } as Edge);
  const graph: StateGraph = { startUids: ['a', 'b'], topUids: ['z'], profileId: 'test', states: {}, heightCm: 162, ape: 1,
    edges: { a: [edge('a', 'z', 5)], b: [edge('b', 'a', 1), edge('b', 'c', 1)], c: [edge('c', 'z', 2)], z: [] } };
  const best = dijkstra(graph, e => e.eps)!;
  expect(best.start).toBe('b');
  expect(best.path.map(e => e.to)).toEqual(['c', 'z']);
  expect(dijkstra(graph, () => Infinity)).toBeNull();
});
