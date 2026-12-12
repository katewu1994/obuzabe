import { signature } from '../contracts';
import { DIR8, REACH_BUCKETS, similar } from '../planner/signature';
import { RequestError, type Budget } from '../server/limits';
import { LIMBS, ShapeSchema, type MemoryEntry, type MemoryMatch, type Step } from '../types';
import { transaction, type Query } from './driver';

// Bump when the one-hop rules change. Short coaching keys such as hand|up
// share the label but do not participate in the movement similarity graph.
const version = 'obuzabe-similarity-v1';
const unavailable = () => new RequestError(503, 'neo4j_similarity_unavailable');

/** Materialize the bounded vocabulary once, including unfamiliar moves
 * that have never been attempted. Run all statements in one seed transaction. */
export async function seedSimilarity(q: Query, initializeOnly = false) {
  if (initializeOnly) {
    const [row] = await q(`RETURN EXISTS { MATCH (:Profile:Obuzabe) } AS registered,
      EXISTS { MATCH ()-[:SIMILAR_TO {owner:'obuzabe'}]->() } AS installed`);
    if (!row?.get('registered')) throw new RequestError(409, 'no_demo_profiles');
    if (row.get('installed')) return;
  }
  const types = [...ShapeSchema.options, 'sidepull', 'undercling'] as const;
  const nodes = LIMBS.flatMap(limb => DIR8.flatMap(dir => REACH_BUCKETS.flatMap(bucket =>
    types.map(type => {
      const key = [limb, dir, bucket, type].join('|');
      const links = Object.entries(similar(key)).filter(([target]) => target !== key)
        .map(([target, weight]) => ({ target, weight }));
      return { key, links };
    }))));
  await q(`UNWIND $nodes AS node
    MERGE (s:MoveSignature {key:node.key})
    SET s.similarityVersion=$version, s.similarityDegree=node.degree`,
  { nodes: nodes.map(({ key, links }) => ({ key, degree: links.length })), version });
  if (!initializeOnly) await q(`MATCH (:MoveSignature)-[r:SIMILAR_TO {owner:'obuzabe'}]->(:MoveSignature) DELETE r`);
  const [row] = await q(`UNWIND $nodes AS node
    MATCH (s:MoveSignature {key:node.key})
    UNWIND node.links AS link MATCH (t:MoveSignature {key:link.target})
    CREATE (s)-[r:SIMILAR_TO {owner:'obuzabe',weight:link.weight}]->(t)
    RETURN count(r) AS total`, { nodes });
  if (row?.get('total') !== nodes.reduce((n, node) => n + node.links.length, 0)) throw unavailable();
}

// A missing source or incomplete neighborhood must trigger the caller's
// explicit local fallback. An intact graph with no match is a valid result.
const neighborhood = `
  UNWIND $keys AS key
  MATCH (s:MoveSignature {key:key, similarityVersion:$version})
  MATCH (s)-[e:SIMILAR_TO {owner:'obuzabe'}]->(t:MoveSignature {similarityVersion:$version})
  WITH s, collect({key:t.key, weight:e.weight}) AS links, count(DISTINCT t.key) AS degree
  WHERE degree=s.similarityDegree AND size(links)=degree
    AND all(link IN links WHERE link.weight=0.5 AND link.key<>s.key)
  WITH s.key AS source, [{key:s.key,weight:1.0}] + links AS neighbors`;

export async function graphSimilar(budget: Budget, key: string, timeout = 850): Promise<Record<string, number>> {
  const rows = await transaction(budget, q => q(neighborhood + `
    UNWIND neighbors AS link RETURN link.key AS target, link.weight AS weight`,
  { keys: [key], version }), timeout, true);
  const out: Record<string, number> = {};
  for (const row of rows) {
    const target = row.get('target'), weight = row.get('weight');
    if (!signature.safeParse(target).success || weight !== (key === target ? 1 : 0.5)) throw unavailable();
    out[target] = weight;
  }
  if (out[key] !== 1 || rows.length < 2) throw unavailable();
  return out;
}

export async function graphMatchMemory(budget: Budget, entries: readonly MemoryEntry[],
  steps: readonly Pick<Step, 'index' | 'signature'>[]): Promise<MemoryMatch | undefined> {
  const moves = steps.flatMap(({ index, signature }) => index > 0 && signature ? [{ index, signature }] : []);
  if (!entries.length || !moves.length) return;
  const keys = entries.map(e => e.signature);
  const rows = await transaction(budget, q => q(neighborhood + `
    WITH source, [move IN $moves WHERE any(link IN neighbors WHERE link.key=move.signature)] AS hits
    RETURN source, [move IN hits | move.index] AS steps,
      CASE WHEN any(move IN hits WHERE move.signature=source) THEN 1.0 ELSE 0.5 END AS weight`,
  { keys, version, moves }), 850, true);
  const bySource = new Map(rows.map(row => [row.get('source'), row]));
  let best: MemoryMatch | undefined, bestWeight = 0;
  // The graph filters the numbered moves. Resolve ties in memory order,
  // independent of the order in which Neo4j returns its records.
  for (const entry of entries) {
    const row = bySource.get(entry.signature);
    if (!row) throw unavailable();
    const hits: number[] = row.get('steps'), weight: number = row.get('weight');
    if (!Array.isArray(hits) || ![0.5, 1].includes(weight)) throw unavailable();
    if (hits.length && (!best || weight > bestWeight || (weight === bestWeight && entry.times > best.entry.times))) {
      bestWeight = weight;
      best = { entry, steps: hits };
    }
  }
  return best;
}
