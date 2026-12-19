import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runAgent } from '@/lib/agent/run';
import { boundedWeights, canRecommend, finalSchema, reflection, reviewedCandidates, schemas, validFinal, type Final } from '@/lib/agent/policy';
import { agentSchema } from '@/lib/contracts';
import * as db from '@/lib/neo4j/driver';
import * as graph from '@/lib/neo4j/similarity';
import * as store from '@/lib/server/memory';
import { Budget } from '@/lib/server/limits';
import { DEFAULT_WEIGHTS, type AgentEvent, type Beta } from '@/lib/types';
import { isolatedDemo } from './local';

isolatedDemo();
const request = agentSchema.parse({ routeId: 'coral', heightCm: 162, goals: ['stable'] });
async function run(input = request) {
  const events: AgentEvent[] = [];
  await runAgent(input, new Budget(), e => events.push(e));
  expect(events.at(-1)).toMatchObject({ type: 'done' });
  return { events, betas: events.find(e => e.type === 'candidates')!.betas };
}
function cues(b: Beta): Final {
  return { selectedBetaId: 'A', summary: { ja: '要点', en: 'Key moves' },
    keyStepNotes: b.steps.filter(s => s.isKey).map(s => ({ stepIndex: s.index, ja: '足で押す。', en: 'Push through feet.' })) };
}

it.each([['coral', 'stiff'], ['ruby', 'flexible']])('compares demanding moves before effort for stable %s', async (routeId, mobility) => {
  const { betas: [best, ...others] } = await run(agentSchema.parse({ ...request, routeId, mobility }));
  expect(best.metrics.armExtension).toBeGreaterThanOrEqual(.8);
  const comparable = others.filter(b => b.metrics.peakBand === best.metrics.peakBand
    && b.metrics.armExtension >= .8 && b.metrics.warningCount === best.metrics.warningCount);
  expect(comparable.length).toBeGreaterThan(0);
  for (const b of comparable) expect(best.metrics.demandingMoves.length).toBeLessThanOrEqual(b.metrics.demandingMoves.length);
});

it('keeps the requested practice match even when only an alternative contains it', async () => {
  const choice = { mode: 'practice', signature: 'LH|up-left|0.85+|crimp' };
  const { events, betas } = await run(agentSchema.parse({ ...request, choice }));
  expect(betas.some(b => b.metrics.practiceHits.length)).toBe(true);
  const hints = events.flatMap(e => e.type === 'tool_result' ? e.hints ?? [] : []);
  expect(hints.join()).not.toMatch(/no similar move/);
});

it('labels deterministic work honestly, replans only once and checks bilingual notes against the chosen route', async () => {
  const { events, betas } = await run();
  const tools = events.filter(e => e.type === 'tool_call');
  expect(tools.filter(t => t.name === 'plan_betas')).toHaveLength(2);
  expect(tools.every(t => t.source !== 'nebius')).toBe(true);
  expect(betas[0].policy).toBe('local');
  const result = cues(betas[0]);
  expect(validFinal(result, betas)).toBe(true);
  expect(finalSchema.safeParse({ ...result, selectedBetaId: 'stale' }).success).toBe(false);
  expect(validFinal({ ...result, keyStepNotes: [] }, betas)).toBe(false);
  expect(validFinal({ ...result, summary: { ja: 'J99へ', en: 'Reach up' } }, betas)).toBe(false);
  for (const field of [{ stepIndex: 999 }, { en: 'Reach for C99' }, { ja: 'S99' }, { ja: 'R99へ' }]) {
    const bad = structuredClone(result);
    Object.assign(bad.keyStepNotes[0], field);
    expect(validFinal(bad, betas)).toBe(false);
  }
  const missing = structuredClone(result);
  missing.keyStepNotes[0].ja = '';
  expect(finalSchema.safeParse(missing).success).toBe(false);
  betas[0].metrics.handStreak = 3;
  const advice = reflection(betas[0], request, DEFAULT_WEIGHTS);
  expect(advice.hints.join()).toMatch(/hands-only/);
  expect(advice.adjusted.reach).toBeGreaterThan(DEFAULT_WEIGHTS.reach);
});

it('permits a real alternate recommendation but prevents new risks and invalidated training goals', async () => {
  const { betas: [first] } = await run();
  const other = structuredClone(first);
  other.betaId = 'another';
  const valid: Final = { ...cues(other), selectedBetaId: 'B' };
  expect(validFinal(valid, [first, other])).toBe(true);
  expect(validFinal(valid, [first])).toBe(false);
  for (const patch of [{ maxReach: 1 }, { maxStrain: 2 }, { avoidHits: [1] }]) {
    const unsafe = { ...other, metrics: { ...other.metrics, ...patch } };
    expect(validFinal(valid, [first, unsafe])).toBe(false);
  }
  first.metrics.practiceHits = [2];
  expect(canRecommend(other, first)).toBe(false);
  first.metrics.practiceHits = [];
  other.steps[1].coordination!.barnDoor = 1;
  expect(canRecommend(other, first)).toBe(false);
});

it('accepts only bounded cost changes, without touching geometry or safety constraints', () => {
  for (const schema of Object.values(schemas)) {
    expect(z.toJSONSchema(schema, { target: 'draft-7' }).additionalProperties).toBe(false);
  }
  for (const weights of [{ geometry: {} }, { reach: NaN }, { heightCm: 190 }]) {
    expect(schemas.set_weights.safeParse({ weights }).success).toBe(false);
  }
  const base = { ...DEFAULT_WEIGHTS, strain: 4 };
  expect(boundedWeights(base, { reach: 100, strain: 10, barn: -2 })).toEqual({ ...base, reach: 1.5, strain: 5 });
  expect(boundedWeights(base, { reach: 2, strain: 5 }, { ...base, reach: 1.2 })).toEqual({ ...base, reach: 1.2 });
});

it('skips a worse replan even with equal peak reach and keeps the first eligible alternative', async () => {
  const { betas: [first] } = await run();
  const other = structuredClone(first);
  other.betaId = 'equivalent';
  const extraLoad = structuredClone(first);
  extraLoad.metrics.demandingMoves.push(-2);
  extraLoad.totalCost = 0;
  expect(reviewedCandidates(first, [extraLoad])).toEqual([]);
  expect(reviewedCandidates(first, [extraLoad, other])).toEqual([other, extraLoad]);
  expect(validFinal({ ...cues(extraLoad), selectedBetaId: 'B' }, [first, extraLoad])).toBe(false);
  const extraReach = structuredClone(first);
  first.metrics.maxReach = extraReach.metrics.maxReach = 0.97;
  first.steps[1].reachRatio = extraReach.steps[1].reachRatio = 0.97;
  first.metrics.warningCount = extraReach.metrics.warningCount = 2;
  first.steps[2].coordination!.barnDoor = 0.82;
  extraReach.entry[1].reachRatio = 0.94;
  expect(canRecommend(extraReach, first)).toBe(false);
});

it('keeps planning when the database fails, without leaking service details', async () => {
  vi.stubEnv('PLANNER_ENGINE', 'neo4j');
  vi.spyOn(db, 'configured').mockReturnValue(true);
  const offline = new Error('sensitive provider response');
  vi.spyOn(db, 'transaction').mockRejectedValue(offline);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { events, betas } = await run();
  expect(betas[0]).toMatchObject({ engine: 'ts', policy: 'local' });
  expect(events).toContainEqual({ type: 'fallback', scope: 'engine', reason: 'neo4j_unavailable' });
  expect(JSON.stringify(events)).not.toContain(offline.message);
});

it('uses graph lookups and explicitly falls back to local similarity when the graph is unavailable', async () => {
  const mem = await store.updateMemory(new Budget(), store.preset());
  vi.spyOn(store, 'updateMemory').mockResolvedValue({ ...mem, storage: 'neo4j' });
  vi.spyOn(db, 'transaction').mockRejectedValue(new Error('sensitive provider response'));
  const move = mem.entries[0];
  const match = vi.spyOn(graph, 'graphMatchMemory').mockResolvedValue({ entry: move, steps: [1] });
  const { events } = await run({ ...request, checkMemory: true });
  expect(match).toHaveBeenCalledOnce();
  expect(events).toContainEqual(expect.objectContaining({ type: 'tool_result', name: 'match_memory', source: 'neo4j' }));
  const lookup = vi.spyOn(graph, 'graphSimilar').mockRejectedValue(new Error('sensitive provider response'));
  const next = await run({ ...request, choice: { mode: 'practice', signature: move.signature } });
  expect(lookup).toHaveBeenCalledOnce();
  expect(next.events).toContainEqual({ type: 'fallback', scope: 'memory', reason: 'local_similarity' });
  expect(next.events).toContainEqual(expect.objectContaining({ type: 'tool_result', name: 'similar_moves', source: 'local' }));
  expect(JSON.stringify(next.events)).not.toContain('sensitive provider response');
});

it('propagates cancellation before calling the next tool', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(runAgent(request, new Budget(controller.signal), () => {})).rejects.toMatchObject({ name: 'AbortError' });
});
