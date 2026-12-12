import { expect, it, vi } from 'vitest';
import * as db from '@/lib/neo4j/driver';
import * as store from '@/lib/neo4j/memory';
import { Budget } from '@/lib/server/limits';
import { preset, updateMemory } from '@/lib/server/memory';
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
