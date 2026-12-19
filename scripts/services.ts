import { existsSync } from 'node:fs';
import { probeTool } from '../lib/agent/model';
import { checkDatabase, serviceError } from '../lib/neo4j/check';
import { closeDriver, configured, transaction } from '../lib/neo4j/driver';
import { seedKnowledge } from '../lib/neo4j/knowledge';
import { ensureGraph, neoPlan } from '../lib/neo4j/planner';
import { graphSimilar, seedSimilarity } from '../lib/neo4j/similarity';
import { similar } from '../lib/planner/signature';
import { candidates } from '../lib/planner/engine/candidates';
import { goalWeights } from '../lib/planner/cost';
import { summarizeExperience } from '../lib/planner/experience';
import { agentProvider } from '../lib/server/ai';
import { health } from '../lib/server/health';
import { Budget, RequestError } from '../lib/server/limits';
import { emptyMemory } from '../lib/server/memoryModel';
import { profile, routeFor } from '../lib/server/profiles';
import { DEFAULT_WEIGHTS, type Personal } from '../lib/types';
import { isRouteId, type RouteId } from '../lib/wall';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const budget = new Budget();
const command = process.argv[2];

async function smoke() {
  const checks = await health(budget, probeTool);
  console.table(checks);
  let ok = checks.vision.ok;
  if (configured()) {
    ok &&= checks.neo4j.ok;
    if (checks.neo4j.ok) {
      // The procedure can be run on an existing profile without changing any costs.
      await transaction(budget, q => q(`MATCH (n:State:Obuzabe) WITH n LIMIT 1
        CALL apoc.algo.dijkstra(n,n,'MOVE>','cost') YIELD weight RETURN weight`), 8000, true);
    }
  } else console.log('SKIP Neo4j credentials missing');
  if (agentProvider()) {
    console.log('Nebius tool calling', checks.agent.ok);
    ok &&= checks.agent.ok;
  } else console.log('SKIP Nebius key or model missing');
  if (!ok) throw new Error();
}

async function main() {
  if (command === 'smoke') return smoke();
  if (command === 'neo4j-check') {
    const result = await checkDatabase(budget);
    console.log('Neo4j', result);
    if (!result.dijkstra) throw new RequestError(503, 'neo4j_apoc_unavailable');
    return;
  }
  // Keep the four rehearsal profiles within the existing per-command query budget.
  const args = process.argv.slice(3);
  const personalized = command === 'parity' && args.at(-1) === '--personal';
  if (personalized) args.pop();
  if (args.length > 1) throw new RequestError(400, 'unknown_route');
  const [selected] = args;
  if (selected !== undefined && !isRouteId(selected)) throw new RequestError(400, 'unknown_route');
  const routes: RouteId[] = selected ? [selected] : ['coral', 'slate'];
  if (!configured()) throw new RequestError(400, 'neo4j_not_configured');
  if (command === 'seed') {
    await transaction(budget, async q => {
      await q('CREATE CONSTRAINT obuzabe_state_uid IF NOT EXISTS FOR (s:Obuzabe) REQUIRE s.uid IS UNIQUE');
      await q('CREATE CONSTRAINT obuzabe_signature_key IF NOT EXISTS FOR (s:MoveSignature) REQUIRE s.key IS UNIQUE');
      await q('CREATE INDEX obuzabe_state_profile IF NOT EXISTS FOR (s:Obuzabe) ON (s.profileId)');
    });
    await transaction(budget, seedKnowledge);
    await transaction(budget, seedSimilarity, 30000);
  } else if (command === 'init-similarity') {
    // Upgrade an existing demo without replacing any state graph or relationship.
    await transaction(budget, q => seedSimilarity(q, true), 30000);
  } else if (command !== 'parity') throw new RequestError(400, 'unknown_command');
  const sample = 'RH|up|0.85+|jug';
  // The CLI can start with a cold Aura connection. Reader lookups stay short.
  const expected = similar(sample), actual = await graphSimilar(budget, sample, 8000);
  if (Object.keys(actual).length !== Object.keys(expected).length ||
    Object.keys(expected).some(key => actual[key] !== expected[key])) throw new RequestError(500, 'similarity_mismatch');
  if (command === 'init-similarity') return;
  for (const id of routes) for (const height of [162, 180]) {
    const p = await profile(id, height, 1);
    const route = routeFor(id);
    console.log(command, p.graph.profileId);
    if (command === 'seed') {
      await transaction(budget, q => ensureGraph(q, route, p), 30000);
    } else {
      const personal: Personal = emptyMemory().personal;
      if (personalized) {
        personal.fear = 1.5;
        personal.gripMult = { sloper: 1.5, crimp: 1.25 };
        personal.reachMult = { 'RH:up': 0.95 };
        const [sample] = await candidates(route, p.graph, { w: DEFAULT_WEIGHTS, personal, avoid: {}, practice: {} }, 1);
        const step = sample?.steps[1];
        if (step?.signature) {
          const shape = route.holds.find(h => h.id === step.to)!.shape;
          personal.experience = summarizeExperience([{ reason: 'grip', moves: [{ signature: step.signature, shape }] }]);
        }
      }
      const ctx = { stable: personalized, w: personalized ? goalWeights(['stable']) : DEFAULT_WEIGHTS,
        personal, avoid: {}, practice: {} };
      const ts = await candidates(route, p.graph, ctx);
      const neo = await neoPlan(route, p, ctx, budget, 3, 1, 'rollback');
      if (!ts.length || neo.length !== ts.length || ts.some((b, i) =>
        Math.abs(b.totalCost - neo[i].totalCost) > 1e-6 || b.handSequence.join() !== neo[i].handSequence.join()
        || JSON.stringify(b.entry) !== JSON.stringify(neo[i].entry)
        || JSON.stringify(b.steps) !== JSON.stringify(neo[i].steps)
        || JSON.stringify(b.metrics) !== JSON.stringify(neo[i].metrics)))
        throw new RequestError(500, 'engine_mismatch');
    }
  }
}
main().catch(err => {
  console.error(serviceError(err));
  process.exitCode = 1;
}).finally(async () => {
  await closeDriver();
  console.log(process.exitCode ? 'Stopped' : 'Finished', command, 'external requests', budget.used);
});
