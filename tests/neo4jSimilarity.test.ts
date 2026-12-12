import { Record as NeoRecord } from 'neo4j-driver';
import { afterEach, expect, it, vi } from 'vitest';
import * as db from '@/lib/neo4j/driver';
import { graphMatchMemory, graphSimilar, seedSimilarity } from '@/lib/neo4j/similarity';
import { matchMemory, similar } from '@/lib/planner/signature';
import { Budget } from '@/lib/server/limits';
import type { MemoryEntry } from '@/lib/types';

afterEach(() => vi.restoreAllMocks());

type Node = { key: string; links: { target: string; weight: number }[] };
const remembered = 'RH|up-left|0.85+|jug', mirror = 'LH|up-right|0.85+|jug';
const unknown = 'RH|up-left|0.85+|unknown';
function entry(signature: string, times: number): MemoryEntry {
  return { signature, times, mode: null, reasons: ['reach'], routes: ['coral'], lastStep: 1, lastHoldId: 'C08' };
}

async function seeded() {
  let nodes: Node[] = [];
  const query = vi.fn<db.Query>(async (statement, params) => {
    if (statement.includes('CREATE (s)-[r:SIMILAR_TO')) {
      nodes = params!.nodes as Node[];
      return [new NeoRecord(['total'], [nodes.reduce((sum, n) => sum + n.links.length, 0)])];
    }
    return [];
  });
  await seedSimilarity(query);
  expect(query).toHaveBeenCalledTimes(3);
  expect(query.mock.calls[1][0]).toContain("SIMILAR_TO {owner:'obuzabe'}");
  return new Map(nodes.map(n => [n.key, n.links]));
}

it('leaves an installed similarity graph untouched during initialization', async () => {
  const q = vi.fn<db.Query>().mockResolvedValue([new NeoRecord(['registered', 'installed'], [true, true])]);
  await seedSimilarity(q, true);
  expect(q).toHaveBeenCalledTimes(1);
  const [check] = q.mock.calls[0];
  expect(check).toContain('MATCH (:Profile:Obuzabe)');
  expect(check).toContain("SIMILAR_TO {owner:'obuzabe'}");
  expect(check).not.toMatch(/\b(CREATE|DELETE|SET|MERGE)\b/i);
});

it('refuses to initialize a database without demo profiles, even with existing links', async () => {
  const q = vi.fn<db.Query>().mockResolvedValue([new NeoRecord(['registered', 'installed'], [false, true])]);
  await expect(seedSimilarity(q, true)).rejects.toMatchObject({ status: 409, message: 'no_demo_profiles' });
  expect(q).toHaveBeenCalledTimes(1);
});

it('adds missing similarity links to an existing demo without deleting anything', async () => {
  const q = vi.fn<db.Query>(async (statement, params) => {
    if (statement.includes('AS installed')) return [new NeoRecord(['registered', 'installed'], [true, false])];
    if (statement.includes('CREATE (s)-[r:SIMILAR_TO')) {
      const nodes = params!.nodes as Node[];
      const total = nodes.reduce((count, node) => count + node.links.length, 0);
      expect(total).toBeGreaterThan(0);
      return [new NeoRecord(['total'], [total])];
    }
    return [];
  });
  await seedSimilarity(q, true);
  expect(q).toHaveBeenCalledTimes(3);
  expect(q.mock.calls[1][0]).toContain('MERGE (s:MoveSignature');
  expect(q.mock.calls[2][0]).toContain("CREATE (s)-[r:SIMILAR_TO {owner:'obuzabe'");
  for (const [statement] of q.mock.calls) expect(statement).not.toMatch(/\b(DELETE|REMOVE|DROP)\b/i);
});

it('seeds every complete signature, omitting self loops and preserving all one-hop weights', async () => {
  const graph = await seeded();
  expect(graph.size).toBe(960);
  for (const [key, links] of graph) {
    const table = Object.fromEntries(links.map(link => [link.target, link.weight]));
    expect(table[key]).toBeUndefined();
    expect(Object.keys(table)).toHaveLength(links.length);
    expect(links.every(link => graph.has(link.target))).toBe(true);
    expect({ [key]: 1, ...table }).toEqual(similar(key));
  }
  expect(graph.get(remembered)).toContainEqual({ target: mirror, weight: 0.5 });
  expect(graph.get(unknown)).toContainEqual({ target: remembered, weight: 0.5 });
});

it('uses one read-only statement per lookup, ignoring prep and preserving exact, repeated and mirrored matches', async () => {
  const graph = await seeded();
  const budget = new Budget();
  const read = vi.spyOn(db, 'transaction').mockImplementation(async (charge, run, timeout, readOnly) => {
    expect(readOnly).toBe(true);
    expect(timeout).toBeLessThan(1000);
    return run(async (statement, params) => {
      charge.take('neo4j');
      expect(statement).toContain('[e:SIMILAR_TO');
      expect(statement).toContain('degree=s.similarityDegree');
      expect(params).not.toHaveProperty('entries');
      const moves = params?.moves as { index: number; signature: string }[] | undefined;
      if (moves) {
        expect(moves.every(m => m.index > 0)).toBe(true);
        expect(statement).toContain('link.key=move.signature');
      }
      return (params!.keys as string[]).toReversed().flatMap(key => {
        const links = graph.get(key);
        if (!links) return [];
        const table = new Map(links.map(link => [link.target, link.weight]));
        table.set(key, 1);
        if (!moves) return [...table].map(([target, weight]) => new NeoRecord(['target', 'weight'], [target, weight]));
        const hits = moves.filter(m => table.has(m.signature));
        const weight = hits.some(m => m.signature === key) ? 1 : 0.5;
        return [new NeoRecord(['source', 'steps', 'weight'], [key, hits.map(m => m.index), weight])];
      });
    });
  });
  expect(await graphSimilar(budget, unknown)).toEqual(similar(unknown));
  const steps = [remembered, null, mirror, mirror, unknown].map((signature, i) => ({ index: i - 1, signature }));
  for (const entries of [
    [entry(remembered, 3)], [entry(remembered, 9), entry(mirror, 1)],
    [entry(unknown, 2), entry(mirror, 2)], [entry('LF|down|<0.7|foothold', 7)],
  ]) {
    expect(await graphMatchMemory(budget, entries, steps)).toEqual(matchMemory(entries, steps));
  }
  expect(await graphMatchMemory(budget, [], steps)).toBeUndefined();
  expect(await graphMatchMemory(budget, [entry(mirror, 1)], steps.slice(0, 2))).toBeUndefined();
  expect(budget.used).toBe(5);
  expect(read).toHaveBeenCalledTimes(5);
});

it('reports unseeded or incomplete graph data instead of pretending memory had no matches', async () => {
  vi.spyOn(db, 'transaction').mockImplementation(async (_, run) => run(async () => []));
  await expect(graphSimilar(new Budget(), remembered)).rejects.toThrow('neo4j_similarity_unavailable');
  await expect(graphMatchMemory(new Budget(), [entry(remembered, 3)], [{ index: 1, signature: mirror }]))
    .rejects.toThrow('neo4j_similarity_unavailable');
  await expect(seedSimilarity(async () => [])).rejects.toThrow('neo4j_similarity_unavailable');
});
