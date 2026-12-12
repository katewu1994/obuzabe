import { readdir } from 'node:fs/promises';
import { Record as Row } from 'neo4j-driver';
import { expect, it, vi } from 'vitest';
import * as db from '@/lib/neo4j/driver';
import * as store from '@/lib/neo4j/memory';
import { Budget } from '@/lib/server/limits';
import { getSettings, preset, updateMemory } from '@/lib/server/memory';
import { apply, emptyMemory, type Memory } from '@/lib/server/memoryModel';
import { isolatedDemo } from './local';

isolatedDemo();

function remote(state: Memory) {
  vi.spyOn(db, 'configured').mockReturnValue(true);
  // No network. Exercise the actual queue and on-disk replay against a second state.
  vi.spyOn(db, 'transaction').mockImplementation(async (_, run) => run(async () => []));
  vi.spyOn(store, 'readMemory').mockImplementation(async () => structuredClone(state));
  return vi.spyOn(store, 'writeMemory').mockImplementation(async (_, cid, next) => {
    expect(cid).toBe('test');
    Object.assign(state, structuredClone(next));
  });
}

it('merges server-only records with pending changes once after an ambiguous commit', async () => {
  const state = emptyMemory();
  const [, earlier, local] = preset();
  apply(state, earlier);
  const offline = await updateMemory(new Budget(), [local]);
  expect(offline).toMatchObject({ pending: true, storage: 'local', entries: [{ times: 1 }] });
  const write = remote(state);
  write.mockImplementationOnce(async (_, _cid, next) => {
    Object.assign(state, structuredClone(next));
    throw new Error('connection dropped after commit');
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect((await updateMemory(new Budget())).pending).toBe(true);
  const synced = await updateMemory(new Budget());
  expect(synced).toMatchObject({ pending: false, storage: 'neo4j', entries: [{ times: 2 }] });
  expect(synced.personal.fear).toBeCloseTo(1.15 ** 2);
  expect(await updateMemory(new Budget())).toEqual(synced);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1][4]).toBe(2);
});

it('validates a preference against the database on a first request from a fresh local copy', async () => {
  const state = emptyMemory();
  const attempt = preset()[1];
  if (attempt.action !== 'stuck') throw new Error('Expected a stuck event');
  apply(state, attempt);
  remote(state);
  const input = { signature: attempt.input.signature, mode: 'practice' as const };
  const snap = await updateMemory(new Budget(), [{ action: 'preference', input }]);
  expect(snap.entries[0]).toMatchObject(input);
  expect(state.prefs[input.signature]).toBe(input.mode);
});

it('persists hosted settings and skills in a single database transaction without a local file', async () => {
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('DEMO_CLIMBER_ID', '');
  const state = emptyMemory();
  const stored = { engine: null, agentMode: null };
  const queries = vi.fn<db.Query>(async (cypher, params) => {
    if (!cypher.includes('DemoSettings')) return [];
    Object.assign(stored, params?.patch);
    return [new Row(['engine', 'agentMode'], [stored.engine, stored.agentMode])];
  });
  const tx = vi.spyOn(db, 'transaction').mockImplementation(async (_, run) => run(queries));
  const read = vi.spyOn(store, 'readMemory').mockImplementation(async () => structuredClone(state));
  vi.spyOn(store, 'writeMemory').mockImplementation(async (_, cid, next) => {
    expect(cid).toBe('hosted-demo');
    Object.assign(state, structuredClone(next));
  });
  const result = await updateMemory(new Budget(), [preset()[1]], { engine: 'neo4j' });
  expect(result).toMatchObject({ storage: 'neo4j', pending: false, demo: { engine: 'neo4j', agentMode: 'local' } });
  expect(tx).toHaveBeenCalledOnce();
  expect(queries).toHaveBeenCalledWith(expect.stringContaining('SET d.revision'), {
    uid: 'demo-settings:hosted-demo', patch: { engine: 'neo4j' },
  });
  expect(queries).toHaveBeenCalledBefore(read);
  await updateMemory(new Budget(), [preset()[2]]);
  expect(queries.mock.calls[1][1]?.patch).toEqual({});
  await updateMemory(new Budget(), [], { agentMode: 'llm' });
  expect(await getSettings(new Budget())).toEqual({ engine: 'neo4j', agentMode: 'llm' });
  expect((await updateMemory(new Budget())).entries[0].times).toBe(2);
  expect(queries.mock.calls.at(-1)?.[0]).toContain('MATCH');
  expect(await readdir(process.env.OBUZABE_DATA_DIR!)).toEqual([]);
});

it('rejects hosted writes and reads when Neo4j is missing or unavailable', async () => {
  vi.stubEnv('VERCEL', '1');
  await expect(updateMemory(new Budget(), preset())).rejects.toMatchObject({ status: 503, message: 'neo4j_not_configured' });
  vi.spyOn(db, 'transaction').mockRejectedValue(new Error('sensitive provider response'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(updateMemory(new Budget(), preset())).rejects.toMatchObject({ status: 503, message: 'memory_unavailable' });
  await expect(getSettings(new Budget())).rejects.toMatchObject({ status: 503, message: 'memory_unavailable' });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive provider response');
  expect(await readdir(process.env.OBUZABE_DATA_DIR!)).toEqual([]);
});
