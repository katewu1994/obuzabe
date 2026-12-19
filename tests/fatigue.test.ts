import { expect, it } from 'vitest';
import { fatigue } from '@/lib/planner/fatigue';
import type { Step } from '@/lib/types';

function loading(hand: 'LH' | 'RH', index: number) {
  return { movingLimb: hand === 'LH' ? 'RH' : 'LH', index, strain: .3,
    supportGrips: [.85, .85], after: { holds: { LF: '1', RF: '2' } } } as Step;
}

it('distinguishes continuous pressure on one arm from alternating hands', () => {
  const bent = [[.55, .55], [.55, .55], [.55, .55]];
  const repeated = fatigue([loading('LH', 1), loading('LH', 2), loading('LH', 3)], bent);
  const alternating = fatigue([loading('LH', 1), loading('RH', 2), loading('LH', 3)], bent);
  expect(repeated.cost).toBeGreaterThan(alternating.cost);
  expect(repeated.peak[0]).toBeGreaterThan(alternating.peak[0]);
  expect(repeated.peak[1]).toBe(0);
  expect(alternating.peak[1]).toBeGreaterThan(0);
});

it('allows partial recovery on extended arms and rescores the solver support shares', () => {
  const middle = { ...loading('RH', 2), movingLimb: 'LF', supportGrips: [.1, .1] } as Step;
  const steps = [loading('LH', 1), middle, loading('LH', 3)];
  const ratios = [[.6, .6], [.85, .85], [.6, .6]];
  const rest = fatigue(steps, ratios);
  expect(rest.recovery).toEqual([2]);
  expect(rest.cost).toBeGreaterThan(0);
  expect(rest.cost).toBeLessThan(fatigue(steps, ratios.map(() => [.6, .6])).cost);
  middle.motion = { loads: [.9, .05, 0, .05], angles: [145, 85, 0, 90] };
  const measured = fatigue(steps, ratios);
  expect(measured.cost).toBeGreaterThan(rest.cost);
  expect(measured.recovery).toEqual([]);
});
