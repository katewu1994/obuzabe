import { Record as Row } from 'neo4j-driver';
import { expect, it, vi } from 'vitest';
import * as driver from '@/lib/neo4j/driver';
import { goalWeights } from '@/lib/planner/cost';
import { candidates, localShortest } from '@/lib/planner/engine/candidates';
import { Budget } from '@/lib/server/limits';
import { emptyMemory } from '@/lib/server/memoryModel';
import { motionInput, refineMotion } from '@/lib/server/motion';
import { planner } from '@/lib/server/plan';
import { profile, routeFor } from '@/lib/server/profiles';
import { LIMBS } from '@/lib/types';
import { isolatedDemo } from './local';

isolatedDemo();
const route = routeFor('coral');
const context = { personal: emptyMemory().personal, w: goalWeights(['stable']), avoid: {}, practice: {} };
const endpoint = 'http://127.0.0.1:8042';
type Input = ReturnType<typeof motionInput>;

function solution(c: Input, cost = 1) {
  return {
    cost, improvement: .02,
    moves: c.moves.map(({ limb, load, touch, end }) => ({
      load, touch, end, angles: [120, 100, 90, 80],
      loads: LIMBS.map((_, j) => limb === j ? 0 : 1 / 3),
    })),
  };
}

it('sends only geometry in a single batch, drops rejected candidates and preserves the training anchors', async () => {
  const { graph } = await profile('coral', 162, 1);
  const seeds = await candidates(route, graph, context);
  const before = structuredClone(seeds);
  vi.stubEnv('MOTION_SERVICE_TOKEN', 'test-only');
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const data = JSON.parse(String(init?.body));
    expect(Object.keys(data).sort()).toEqual(['ape', 'candidates', 'heightCm', 'mobility', 'version']);
    expect(data.candidates).toHaveLength(3);
    for (const c of data.candidates) {
      expect(Object.keys(c).sort()).toEqual(['contacts', 'mobilityLimit', 'moves', 'start']);
      expect(Object.keys(c.moves[0]).sort()).toEqual(['end', 'limb', 'load', 'target', 'touch']);
    }
    const last = solution(data.candidates[2]);
    last.moves[0].end = [last.moves[0].end[0] + 1, last.moves[0].end[1], last.moves[0].end[2]];
    return Response.json({ version: 1, candidates: [null, solution(data.candidates[1], 900), last] });
  });
  const budget = new Budget();
  const result = await refineMotion(endpoint, route, graph, seeds, 1, budget);
  expect(budget.used).toBe(1);
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toBe(endpoint + '/v1/solve');
  expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer test-only' } });
  expect(result.map(b => b.betaId)).toEqual([seeds[2].betaId, seeds[1].betaId]);
  expect(result[0].entry[1].after.hip.x).toBeCloseTo(seeds[2].entry[1].after.hip.x + 1);
  expect(result[0].entry[2].before).toBe(result[0].entry[1].after);
  expect(result[0].steps.map(s => s.signature)).toEqual(seeds[2].steps.map(s => s.signature));
  expect(seeds).toEqual(before);
});

it('hands a solved search back to the same Neo4j edges on replan, outside its transaction', async () => {
  const p = await profile('coral', 162, 1);
  const path = (await localShortest(p.graph, context)(new Map()))!;
  const ids = [path.start, ...path.path.map(e => e.to)];
  const installed: Record<string, number>[] = [];
  let active = false;
  vi.spyOn(driver, 'configured').mockReturnValue(true);
  vi.spyOn(driver, 'transaction').mockImplementation(async (_, work) => {
    active = true;
    try {
      return await work(async (query, params) => {
        if (query.includes('RETURN p.version')) return [new Row(['version'], [p.version])];
        if (params?.costs) installed.push(params.costs as Record<string, number>);
        return [new Row(['ids', 'weight'], [ids, 1])];
      });
    } finally {
      active = false;
    }
  });
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    expect(active).toBe(false);
    const [candidate] = JSON.parse(String(init?.body)).candidates;
    return Response.json({ version: 1, candidates: [solution(candidate)] });
  });
  vi.stubEnv('MOTION_SERVICE_URL', endpoint);
  const emit = vi.fn();
  const plan = planner('neo4j', new Budget(), emit);
  const [first] = await plan(route, p, context, 1, 1);
  const [second] = await plan(route, p, context, 1, 2);
  expect(emit).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(second.engine).toBe('neo4j');
  expect(second.totalCost).toBeCloseTo(first.totalCost);
  const changed = Object.keys(installed[0]).filter(key => installed[1][key] > installed[0][key]);
  expect(changed.sort()).toEqual(path.path.map(e => e.from + '>' + e.to).sort());
});

it.each(['offline', 'size', 'unloaded', 'sum', 'touch', 'range'])('falls back once on %s without retrying', async problem => {
  const p = await profile('coral', 162, 1);
  vi.stubEnv('MOTION_SERVICE_URL', endpoint);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    if (problem === 'offline') throw new Error('private details');
    const [candidate] = JSON.parse(String(init?.body)).candidates;
    const answer = solution(candidate);
    const m = answer.moves[0];
    if (problem === 'size') answer.moves.pop();
    if (problem === 'unloaded') m.loads = [.25, .25, .25, .25];
    if (problem === 'sum') m.loads = [0, 0, 0, 0];
    if (problem === 'touch') m.touch = [m.touch[0] + 1, m.touch[1], m.touch[2]];
    if (problem === 'range') m.end = [m.end[0] + 100, m.end[1], m.end[2]];
    return Response.json({ version: 1, candidates: [answer] });
  });
  const emit = vi.fn(), budget = new Budget();
  const plan = planner('ts', budget, emit);
  for (const round of [1, 2]) {
    const [b] = await plan(route, p, context, 1, round);
    expect(b.motion).toBeUndefined();
  }
  expect(emit.mock.calls).toEqual([[{ type: 'fallback', scope: 'motion', reason: 'motion_unavailable' }]]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(budget.used).toBe(1);
});

it('never sends cleartext off-host or authenticated geometry to a redirect', async () => {
  const { graph } = await profile('coral', 162, 1);
  const seed = await candidates(route, graph, context, 1);
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'));
  for (const base of ['https://untrusted.invalid', 'http://user:pass@localhost', 'http://untrusted.invalid']) {
    if (base.startsWith('http:')) vi.stubEnv('MOTION_SERVICE_TOKEN', 'test-only');
    await expect(refineMotion(base, route, graph, seed, 1, new Budget())).rejects.toThrow('motion_config');
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('stops at two batches per read and respects service backoff', async () => {
  const p = await profile('coral', 162, 1);
  const budget = new Budget();
  budget.take('motion');
  budget.take('motion');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(() => budget.take('motion')).toThrow('budget_exhausted');
  expect(budget.used).toBe(2);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': '30' } }));
  vi.stubEnv('MOTION_SERVICE_URL', endpoint);
  for (let i = 0; i < 2; i++) {
    const emit = vi.fn();
    await planner('ts', new Budget(), emit)(route, p, context, 1);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ scope: 'motion' }));
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});
