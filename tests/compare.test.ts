import { expect, it } from 'vitest';
import { comparisonClock, sharedSplit } from '@/lib/planner/compare';
import { firstDivergence } from '@/lib/planner/steps';
import type { Beta, Step } from '@/lib/types';
import { ROUTES } from '@/lib/wall';

const route = ROUTES.coral;
const stance = { LH: 'C08', RH: 'C08', LF: 'C07', RF: 'C06' };
const fixture = (heightCm: number, index: number): Beta => {
  const steps = Array.from({ length: 10 }, (_, i) => ({
    index: i, before: { holds: i === index ? stance : { ...stance, RH: heightCm + '-' + i } },
    movingLimb: i ? heightCm > 170 ? 'LH' : 'RH' : null, to: i ? heightCm > 170 ? 'C11' : 'C10' : null,
    reachRatio: 0.9,
  })) as Step[];
  return { heightCm, steps, entry: [{ index: -2 }], routeId: route.id } as Beta;
};

it('preserves the first split and finds a later split even at different move numbers', () => {
  const a = fixture(162, 6), b = fixture(180, 7);
  const split = firstDivergence(a, b);
  expect(split).toBe(1);
  expect(sharedSplit(route, a, b, split)).toEqual({ a: 6, b: 7 });
  expect(sharedSplit(route, b, a, split)).toEqual({ a: 7, b: 6 });
  expect(sharedSplit(route, a, b, 6)).toBeNull();
});

it('prefers a step up by the shorter climber over another long reach', () => {
  const a = fixture(162, 6), b = fixture(180, 7);
  const before = { ...a.steps[4].before, holds: { ...stance, LF: 'C05' } };
  Object.assign(a.steps[4], { before, movingLimb: 'LF', from: 'C05', to: 'C07' });
  Object.assign(b.steps[5], { before, reachRatio: 0.86 });
  expect(sharedSplit(route, a, b, 1)).toEqual({ a: 4, b: 5 });
});

it('skips missing paths, equal heights and unmatched or identical next moves', () => {
  const a = fixture(162, 6), b = fixture(180, 7);
  expect(sharedSplit(route, null, b, null)).toBeNull();
  expect(sharedSplit(route, a, a, null)).toBeNull();
  expect(sharedSplit(route, a, fixture(162, 7), 1)).toBeNull();
  Object.assign(b.steps[7], { movingLimb: 'RH', to: 'C10' });
  expect(sharedSplit(route, a, b, 1)).toBeNull();
  b.steps[7].before.holds = { ...stance, RF: 'C03' };
  b.steps[7].to = 'C11';
  expect(sharedSplit(route, a, b, 1)).toBeNull();
});

it('aligns identical stances without skipping or replaying either path', () => {
  const a = fixture(162, 4), b = fixture(180, 7);
  const clock = comparisonClock(a, b, { a: 4, b: 7 });
  expect(clock.marker).toBe(7);
  expect(clock.total).toBe(13);
  expect(clock.position('a', 6)).toEqual({ waiting: true, index: 3 });
  expect(clock.position('b', 6)).toEqual({ waiting: false, index: 6 });
  expect(clock.position('a', 7)).toEqual({ waiting: false, index: 4 });
  expect(clock.position('b', 7)).toEqual({ waiting: false, index: 7 });
  for (const side of ['a', 'b'] as const) {
    const slots = Array.from({ length: clock.total + 2 }, (_, i) => clock.position(side, i - 2));
    expect(slots.filter(s => !s.waiting).map(s => s.index)).toEqual(Array.from({ length: 12 }, (_, i) => i - 2));
  }
  const single = comparisonClock(a, null, null);
  expect(single.total).toBe(a.steps.length);
  expect(single.position('b', 1).waiting).toBe(true);
  expect(single.position('a', 1)).toEqual({ index: 1, waiting: false });
});
