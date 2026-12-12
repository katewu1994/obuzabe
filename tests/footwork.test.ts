import { expect, it } from 'vitest';
import { bodyDims } from '@/lib/body/anthropometry';
import { edgeCost } from '@/lib/planner/cost';
import { coordination, type Edge } from '@/lib/planner/moveFeatures';
import { emptyMemory } from '@/lib/server/memoryModel';
import { DEFAULT_WEIGHTS, type Vec } from '@/lib/types';

const d = bodyDims(162);
const hip = { x: 0, y: 0 };
const hands = [{ x: 0, y: 85 }, { x: 25, y: 85 }];
const ctx = { w: DEFAULT_WEIGHTS, personal: emptyMemory().personal, avoid: {}, practice: {} };

// Isolate footwork by holding grip, endpoint extension and joint strain constant.
function cost(li: number, from: Vec[], to: Vec[]) {
  return edgeCost({
    ...coordination(d, li, hip, from, to),
    reachRatio: 0.6, gripCost: 0.1, footRaise: 0, hipShift: 0, mobNeed: 1,
    strain: 0, hipOut: 0, eps: 0,
  } as Edge, ctx);
}

it('loads the planted foot, reversing sides when the next foot moves', () => {
  const points = [...hands, { x: -40, y: -40 }, { x: 40, y: -40 }];
  const supported = (li: number, x: number) => coordination(d, li, { x, y: 0 }, points, points).supportCost;
  expect(supported(2, 20)).toBeLessThan(supported(2, -20));
  expect(supported(3, -20)).toBeLessThan(supported(3, 20));
});

it('prefers finishing a foot swap before moving a hand on a crowded stance', () => {
  const shared = { x: -20, y: -45 };
  const start = [...hands, shared, { x: 20, y: -65 }];
  const together = [...hands, shared, shared];
  const separate = [...hands, { x: -45, y: -25 }, shared];
  const reach = (p: Vec[]) => [p[0], { x: 25, y: 100 }, p[2], p[3]];
  const first = cost(3, start, together);
  const feetFirst = first + cost(2, together, separate) + cost(1, separate, reach(separate));
  const alternating = first + cost(1, together, reach(together)) + cost(2, reach(together), reach(separate));
  expect(Number.isFinite(first)).toBe(true);
  expect(feetFirst).toBeLessThan(alternating);
});

it('allows a short intermediate step to beat a long sweep with the same final reach', () => {
  const stance = (x: number, y: number) => [...hands, { x, y }, { x: 20, y: -45 }];
  const start = stance(-65, -75), middle = stance(-35, -25), end = stance(-5, 32);
  expect(cost(2, start, middle) + cost(2, middle, end)).toBeLessThan(cost(2, start, end));
  expect(cost(2, start, middle)).toBeCloseTo(0.15 * DEFAULT_WEIGHTS.step + 0.1);
});
