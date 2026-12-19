import { expect, it } from 'vitest';
import type { Sequence } from '@/lib/contracts';
import { experienceCost, gripMultiplier } from '@/lib/planner/experience';
import type { Edge } from '@/lib/planner/moveFeatures';
import { stability } from '@/lib/planner/stability';
import { apply, changeSchema, emptyMemory, memorySchema, snapshot, type Change, type Memory } from '@/lib/server/memoryModel';
import type { StuckReason } from '@/lib/types';

// Stored observations after graph validation. The same reach can use
// different footholds, which should result in different position scores.
type Move = Sequence['moves'][number];
const reach: Move = {
  signature: 'RH|up|0.85+|jug', step: 1, holdId: 'C08', shape: 'jug',
  from: 'coral:162:1.00|C05|C06|C02|C03', to: 'coral:162:1.00|C05|C08|C02|C03',
};
const narrow = { ...reach, from: reach.from.replace('C03', 'C02'), to: reach.to.replace('C03', 'C02') };
const event = (id: string) => ({ id, at: id, routeId: 'coral' as const, heightCm: 162 });
const sequence = (moves: Move[]): Sequence => ({ ape: 1, mobility: 1, moves });
const failed = (id: string, reason: StuckReason, move = reach): Change => ({
  action: 'stuck', input: { ...event(id), reason, step: move.step, holdId: move.holdId,
    signature: move.signature, sequence: sequence([move]) },
});
const sent = (id: string, ...moves: Move[]): Change => ({
  action: 'sent', input: { ...event(id), shapes: [], sequence: moves.length ? sequence(moves) : undefined },
});
const personal = (s: Memory) => snapshot(s, { engine: 'ts', agentMode: 'local' }, false, false, null).personal;
const edge = (move: Move, swing = 0): Edge => ({
  ...move, fromHold: 5, toHold: 7, limb: 'RH', li: 1, handKey: 'RH:C08', reachKey: 'RH:up',
  barnDoor: swing, releaseGap: 0, offBase: 0, stepUp: 0, reachRatio: .89, gripShape: move.shape,
  gripCost: .1, supportGrips: [{ shape: 'jug', cost: .1 }], hipShift: .3, footRaise: 0, entryLoad: 0,
  isMatch: false, crossed: false, tHip: { x: 300, y: 130 }, tHipZ: 30, lockOff: 0, stanceWidth: 1,
  travelCost: 0, supportCost: 0, highToe: -.5, eps: 0, mobNeed: 1, strain: .2, strainJoint: 'elbow', hipOut: .1,
});

it('restores one comparable reach per confirmed send in the same limb and direction', () => {
  const s = emptyMemory();
  apply(s, failed('01', 'reach'));
  apply(s, failed('02', 'reach'));
  apply(s, failed('03', 'fear'));
  const before = personal(s);
  apply(s, sent('04'));
  expect(personal(s)).toEqual(before);
  expect(s.sends).toHaveLength(1);
  apply(s, sent('05', ...['LH|up|0.85+|jug', 'RH|up-left|0.85+|jug', 'RH|up|0.7-0.85|jug']
    .map(signature => ({ ...reach, signature }))));
  expect(s.personal.reachMult).toEqual({ 'RH:up': 0.95 ** 2 });
  const success = sent('06', reach, narrow);
  apply(s, success);
  apply(s, changeSchema.parse(JSON.parse(JSON.stringify(success))));
  expect(s.personal.reachMult).toEqual({ 'RH:up': 0.95 });
  expect(personal(s).experience?.patterns[reach.signature].successes).toBe(1);
  apply(s, sent('07', reach));
  apply(s, sent('08', reach));
  expect(s.personal.reachMult).toEqual({ 'RH:up': 1 });
});

it('keeps near-limit reach evidence through easy sends and recovers from the floor', () => {
  const s = emptyMemory();
  for (let i = 0; i < 8; i++) apply(s, failed('0' + i, 'reach'));
  apply(s, failed('08', 'reach', { ...reach, signature: 'RH|up|<0.7|jug' }));
  apply(s, sent('09', { ...reach, signature: 'RH|up|<0.7|jug' }));
  expect(s.personal.reachMult['RH:up']).toBe(0.8);
  apply(s, sent('10', reach));
  expect(s.personal.reachMult['RH:up']).toBeGreaterThan(0.8);
});

it('does not credit an approach as a successful send or retroactively erase a later miss', () => {
  const s = emptyMemory();
  apply(s, failed('02', 'reach'));
  apply(s, sent('01', reach));
  const step = { from: reach.to, to: reach.to.replace('C02', 'C04'), step: 2, holdId: 'C04',
    signature: 'LF|up-left|0.7-0.85|foothold', shape: 'foothold' } as const;
  apply(s, { action: 'stuck', input: { ...event('03'), reason: 'footwork', holdId: step.holdId,
    step: 2, signature: step.signature, sequence: sequence([reach, step]) } });
  expect(s.personal.reachMult).toEqual({ 'RH:up': 0.95 });
  const x = personal(s).experience!;
  expect(x.patterns[reach.signature]).toMatchObject({ failures: 1, successes: 1 });
  expect(x.footwork[step.signature]).toMatchObject({ failures: 1, successes: 0 });
  expect(s.personal).not.toHaveProperty('experience');
});

it('distinguishes stance-specific footwork from limited reach and responds to later successes', () => {
  const s = emptyMemory();
  apply(s, failed('01', 'footwork', narrow));
  const first = experienceCost(edge(narrow), personal(s));
  apply(s, failed('02', 'footwork', narrow));
  expect(s.personal).toEqual(emptyMemory().personal);
  expect(first).toBeGreaterThan(0);
  expect(experienceCost(edge(narrow), personal(s))).toBeGreaterThan(first);
  expect(experienceCost(edge(reach), personal(s))).toBe(0);
  expect(experienceCost({ ...edge(reach), supportCost: 2 }, personal(s))).toBeGreaterThan(0);
  apply(s, sent('03', reach));
  expect(experienceCost(edge(narrow), personal(s))).toBeGreaterThan(0);
  expect(experienceCost(edge(reach), personal(s))).toBeLessThan(0);
  expect(experienceCost({ ...edge(reach), fromHold: null }, personal(s))).toBe(0);
});

it('uses side-specific grip evidence for both supporting hands, independently of the shoes', () => {
  const s = emptyMemory();
  apply(s, failed('01', 'grip'));
  const p = personal(s);
  const right = gripMultiplier(p, 'RH', 'jug');
  expect(right).toBeGreaterThan(1);
  for (const limb of ['LH', 'LF', 'RF'] as const) expect(gripMultiplier(p, limb, 'jug')).toBe(1);
  const grip = { shape: 'jug', cost: .2 } as const;
  const supports = (li: number) => stability({ ...edge(reach), li, supportGrips: li < 2 ? [grip] : [grip, grip] }, p).supports;
  expect(supports(0)).toEqual([.2 * right]);
  expect(supports(1)).toEqual([.2]);
  expect(supports(2)).toEqual([.2, .2 * right]);
  expect(gripMultiplier({ ...emptyMemory().personal, gripMult: { jug: 1.3 } }, 'RH', 'jug')).toBe(1.3);
  apply(s, sent('02', reach));
  expect(gripMultiplier(personal(s), 'RH', 'jug')).toBeLessThan(right);
});

it('weights recent experience, stays bounded and deterministically replays pending events and undo', () => {
  const s = emptyMemory();
  apply(s, sent('02', reach));
  apply(s, failed('01', 'fear'));
  const recentSend = experienceCost(edge(reach), personal(s));
  const other = emptyMemory();
  apply(other, sent('01', reach));
  apply(other, failed('02', 'fear'));
  expect(experienceCost(edge(reach), personal(other))).toBeGreaterThan(recentSend);
  expect(experienceCost(edge(reach, 1), personal(other))).toBeGreaterThan(experienceCost(edge(reach), personal(other)));
  const copy = memorySchema.parse(JSON.parse(JSON.stringify(s)));
  expect(personal(copy)).toEqual(personal(s));
  apply(copy, { action: 'undoStuck', id: '01' });
  const onlySend = emptyMemory();
  apply(onlySend, sent('02', reach));
  expect(personal(copy)).toEqual(personal(onlySend));
  for (let i = 10; i < 50; i++) {
    apply(s, failed(String(i), 'fear'));
    apply(copy, sent(String(i), reach));
  }
  expect(experienceCost(edge(reach, 1), personal(s))).toBeLessThanOrEqual(0.8);
  expect(experienceCost(edge(reach), personal(copy))).toBeGreaterThanOrEqual(-0.2);
  apply(copy, { action: 'reset' });
  expect(personal(copy)).toEqual(emptyMemory().personal);
});
