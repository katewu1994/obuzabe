import { expect, it } from 'vitest';
import { POST as sent } from '@/app/api/sent/route';
import { POST as stuck } from '@/app/api/stuck/route';
import { contactTrace } from '@/lib/api';
import { goalWeights } from '@/lib/planner/cost';
import { candidates } from '@/lib/planner/engine/candidates';
import { Budget } from '@/lib/server/limits';
import { updateMemory } from '@/lib/server/memory';
import { emptyMemory } from '@/lib/server/memoryModel';
import { profile, routeFor } from '@/lib/server/profiles';
import { isolatedDemo, post } from './local';

isolatedDemo();
const base = { routeId: 'coral', heightCm: 162, shapes: [] };

async function sample() {
  const { graph } = await profile('coral', 162, 1);
  const [a, b] = await candidates(routeFor('coral'), graph, {
    w: goalWeights(['stable']), stable: true, personal: emptyMemory().personal, avoid: {}, practice: {},
  });
  return { a, b };
}

it('learns only the explicitly confirmed alternative and checks the failed step against its prefix', async () => {
  const { a, b } = await sample();
  const state = () => updateMemory(new Budget());
  expect((await sent(post(base))).status).toBe(200);
  expect((await state()).personal).toEqual(emptyMemory().personal);
  const move = b.steps[1];
  const attempt = { routeId: base.routeId, heightCm: base.heightCm, signature: move.signature,
    step: 1, holdId: move.to, reason: 'reach', trace: contactTrace(b, 'normal', 1) };
  expect((await stuck(post({ ...attempt, step: 2 }))).status).toBe(400);
  expect((await stuck(post(attempt))).status).toBe(200);
  const direction = move.signature!.split('|').slice(0, 2).join(':');
  expect((await state()).personal.reachMult[direction]).toBe(.95);
  const trace = contactTrace(b, 'normal');
  expect((await sent(post({ ...base, trace }))).status).toBe(200);
  const saved = await state();
  expect(saved.sends).toBe(2);
  expect(saved.personal.reachMult[direction]).toBe(1);
  const positions = saved.personal.experience!.positions;
  const keys = (states: string[], first: number) =>
    states.slice(first).map((to, i) => states[first + i - 1] + '>' + to);
  expect(Object.keys(positions).sort()).toEqual(keys(trace.states, b.entry.length).sort());
  expect(Object.keys(positions).sort()).not.toEqual(keys(contactTrace(a, 'normal').states, a.entry.length).sort());
  expect(saved.attempts[0].sequence?.moves).toHaveLength(1);
});

it('rejects truncated, skipped, cyclic, cross-profile and client-authored training evidence', async () => {
  const { a } = await sample();
  const trace = contactTrace(a, 'normal'), ids = trace.states;
  for (const states of [ids.slice(0, -1), [ids[0], ...ids.slice(2)], [ids[0], ...ids], ['constructor', ...ids.slice(1)]]) {
    expect((await sent(post({ ...base, trace: { ...trace, states } }))).status).toBe(400);
  }
  expect((await sent(post({ ...base, trace, heightCm: 170 }))).status).toBe(400);
  expect((await sent(post({ ...base, sequence: { moves: [] } }))).status).toBe(400);
  expect((await updateMemory(new Budget())).sends).toBe(0);
});
