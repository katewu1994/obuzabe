import { Record as Row } from 'neo4j-driver';
import { expect, it, vi } from 'vitest';
import type { Sequence } from '@/lib/contracts';
import type { Query } from '@/lib/neo4j/driver';
import { readMemory, writeMemory } from '@/lib/neo4j/memory';
import { emptyMemory, snapshot, type Memory } from '@/lib/server/memoryModel';

const profile = 'coral:162:1.02|';
const start = profile + 'C05|C06|C02|C03';
const first = profile + 'C05|C08|C02|C03';
const second = profile + 'C05|C08|C04|C03';
const sequence: Sequence = { ape: 1.02, mobility: 1.2, moves: [
  { step: 1, signature: 'RH|up|0.85+|jug', from: start, to: first, holdId: 'C08', shape: 'jug' },
  { step: 2, signature: 'LF|up-left|0.7-0.85|foothold', from: first, to: second, holdId: 'C04', shape: 'foothold' },
] };
const base = { at: '2026-01-02', routeId: 'coral' as const, heightCm: 162 };
const attempt: Memory['attempts'][number] = { ...base, id: 'attempt', reason: 'footwork',
  holdId: 'C04', step: 2, signature: sequence.moves[1].signature, sequence };
const send: Memory['sends'][number] = { ...base, id: 'send', shapes: ['jug'], sequence };
const legacy = { ...base, id: 'legacy', at: '2026-01-01', shapes: ['jug' as const] };
const unconfirmed = { ...base, id: 'plain', shapes: [] };

it('stores step-specific support and approach for both outcomes in one climber-scoped write', async () => {
  const q = vi.fn<Query>(async () => []);
  await writeMemory(q, 'test', { ...emptyMemory(), attempts: [attempt], sends: [legacy, send, unconfirmed] },
    false, new Set(), 0);
  expect(q).toHaveBeenCalledOnce();
  const [cypher, params] = q.mock.calls[0];
  expect(cypher).toContain('MERGE (c:Climber {id:$cid})');
  expect(cypher).toContain('MERGE (c)-[:HAS_ATTEMPT]->(n:Attempt {id:a.id})');
  expect(cypher).toContain('MERGE (c)-[:HAS_SEND]->(n:Send {id:a.id})');
  expect(cypher.match(/:STUCK_ON/g)).toHaveLength(1);
  for (const rel of ['ATTEMPTED', 'COMPLETED']) {
    expect(cypher).toContain(`MERGE (n)-[e:${rel} {step:toInteger(m.step)}]->(t)`);
  }
  const stored = { ape: 1.02, mobility: 1.2, moves: [
    { step: 1, signature: sequence.moves[0].signature, props: {
      limb: 'RH', direction: 'up', support: ['LH:C05', 'LF:C02', 'RF:C03'],
      fromUid: start, toUid: first, fromHold: 'C06', holdId: 'C08', shape: 'jug',
    } },
    { step: 2, signature: sequence.moves[1].signature, props: {
      limb: 'LF', direction: 'up-left', support: ['LH:C05', 'RH:C08', 'RF:C03'],
      fromUid: first, toUid: second, fromHold: 'C02', holdId: 'C04', shape: 'foothold',
    } },
  ] };
  expect(params?.cid).toBe('test');
  expect(params?.attempts).toStrictEqual([{ ...attempt, sequence: stored }]);
  expect(params?.sends).toStrictEqual([legacy, { ...send, sequence: stored }, unconfirmed]);
});

it('reconstructs ordered moves and local event fields from unordered Neo4j projections', async () => {
  const reversed = { ...sequence, moves: [...sequence.moves].reverse() };
  const q = vi.fn<Query>(async () => [new Row(
    ['attempts', 'sends', 'prefs', 'reach', 'grip', 'fear', 'mobility'],
    [[{ ...attempt, sequence: reversed }], [{ ...send, sequence: reversed }, legacy, unconfirmed], [], [], [], 1, 1],
  )]);
  const remote = await readMemory(q, 'test');
  const local = { ...emptyMemory(), attempts: [attempt], sends: [legacy, unconfirmed, send] };
  expect(remote).toStrictEqual(local);
  const demo = { engine: 'neo4j', agentMode: 'local' } as const;
  expect(snapshot(remote, demo, true, false, null).personal).toStrictEqual(
    snapshot(local, demo, false, false, null).personal);
  expect(q).toHaveBeenCalledOnce();
  const [cypher, params] = q.mock.calls[0];
  expect(params).toEqual({ cid: 'test' });
  expect(cypher).toContain('CASE WHEN n.ape IS NULL');
  expect(cypher).toContain('[(n)-[e:ATTEMPTED]->(t:MoveSignature)');
  expect(cypher).toContain('[(n)-[e:COMPLETED]->(t:MoveSignature)');
  expect(cypher).toContain('from:e.fromUid,to:e.toUid,signature:t.key');
});

it('skips previously synced sequences and removes only owned events on undo and reset', async () => {
  const q = vi.fn<Query>(async () => []);
  const ids = new Set([attempt.id]);
  const state = { ...emptyMemory(), attempts: [attempt], sends: [send] };
  await writeMemory(q, 'test', state, false, ids, 1);
  expect(q.mock.calls[0][1]).toMatchObject({ attempts: [], sends: [] });
  q.mockClear();
  await writeMemory(q, 'test', { ...state, attempts: [] }, false, ids, 1);
  expect(q.mock.calls[0][0]).toContain('(:Climber {id:$cid})-[:HAS_ATTEMPT]->(a:Attempt)');
  expect(q.mock.calls[0][0]).toContain('DETACH DELETE a');
  expect(q.mock.calls[0][1]).toEqual({ cid: 'test', removed: [attempt.id] });
  q.mockClear();
  await writeMemory(q, 'test', emptyMemory(), true, ids, 1);
  expect(q.mock.calls[0]).toEqual([
    'MATCH (:Climber {id:$cid})-[:HAS_ATTEMPT|HAS_SEND]->(a) DETACH DELETE a', { cid: 'test' },
  ]);
  expect(q.mock.calls.at(-1)?.[1]).toMatchObject({ attempts: [], sends: [] });
});
