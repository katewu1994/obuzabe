import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { POST } from '../app/api/agent/route';
import { readEvents } from '../lib/api';
import { checkDatabase, serviceError } from '../lib/neo4j/check';
import { closeDriver, configured, withGraphRollback } from '../lib/neo4j/driver';
import { Budget } from '../lib/server/limits';
import { profile } from '../lib/server/profiles';

// Only this explicitly invoked rehearsal makes paid requests. Run the actual
// handler with a synthetic climber and never read or write the demo history.
let calls = 0;
const full = process.argv.includes('--full');
const preflight = new Budget();
async function main() {
  if (full && (process.env.MOTION_SERVICE_URL !== 'http://127.0.0.1:18046' ||
    !process.env.MOTION_SERVICE_TOKEN)) return 'paired_motion_required';
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  if (full && !configured()) return 'neo4j_not_configured';
  const dir = await mkdtemp(join(tmpdir(), 'obuzabe-live-'));
  try {
    Object.assign(process.env, {
      OBUZABE_DATA_DIR: dir, OBUZABE_CACHE_DIR: join(dir, 'graphs'), DEMO_CLIMBER_ID: 'synthetic-' + randomUUID(),
      ...(!full && { NEO4J_URI: '', MOTION_SERVICE_URL: '' }),
      PLANNER_ENGINE: full ? 'neo4j' : 'ts', AGENT_MODE: 'llm', DEMO_REQUIRE_LLM: 'true',
    });
    // The latency gate uses a precomputed profile. Warm only the temporary cache.
    await profile('coral', 162, 1);
    if (full) {
      // Same as checking Aura on the demo panel. Do this before any paid
      // decision. Report setup time separately from the timed reader request.
      const connect = performance.now();
      try {
        const db = await checkDatabase(preflight);
        if (!db.dijkstra || db.contents !== 'obuzabe_profiles') return 'database_not_ready';
      } catch (error) { return serviceError(error); }
      console.log('Neo4j preflight', Math.round(performance.now() - connect), 'ms');
    }
    const start = performance.now();
    const response = await POST(new Request('http://127.0.0.1/api/agent', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routeId: 'coral', heightCm: 162, goals: ['stable'], checkMemory: false }),
    }));
    if (!response.ok || !response.body) return 'agent_http_' + response.status;
    let delivered = false, fallback = false;
    const decisions: string[] = [];
    for await (const event of readEvents(response.body)) {
      if (full && event.type === 'tool_result' && event.source === 'neo4j')
        console.log('Neo4j', event.name, Math.round(performance.now() - start), 'ms');
      if (event.type === 'tool_result' && event.source === 'nebius') {
        decisions.push(event.name);
        // Print only server-calculated weight changes or status, never model prose.
        console.log('Nebius', event.name, event.name === 'finalize' ? '' : event.summary.en);
      }
      if (event.type === 'fallback' && (full || event.reason !== 'local_record')) {
        console.log('Fallback', event.scope, event.reason);
        fallback = true;
      }
      if (event.type === 'beta') {
        const ms = Math.round(performance.now() - start);
        console.log('Recommendation', event.beta.metrics.steps, 'moves, beta in', ms, 'ms');
        console.log('Engine', event.beta.engine, 'motion', !!event.beta.motion, 'median', event.beta.metrics.armExtension);
        delivered = event.beta.provider === 'nebius' && event.beta.policy === 'llm' && ms <= 30000 &&
          (!full || (event.beta.engine === 'neo4j' && !!event.beta.motion && (event.beta.metrics.armExtension ?? 0) >= .8));
      }
      if (event.type === 'error') {
        calls = event.requests;
        if (event.retryAfter) console.error('Retry after', event.retryAfter, 'seconds');
        return event.message;
      }
      if (event.type === 'done') {
        calls = event.requests;
        const correct = decisions.join() === 'set_weights,review_betas,finalize' || decisions.join() === 'set_weights,finalize';
        if (!correct || fallback || !delivered || (!full && calls !== decisions.length)) return 'live_run_incomplete';
        return 'complete';
      }
    }
    return 'incomplete_stream';
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

withGraphRollback(main).finally(closeDriver).catch(() => 'rehearsal_failed').then(reason => {
  console.log('Stop reason', reason, '· requests including preflight and loopback', calls + preflight.used);
  if (reason !== 'complete') process.exitCode = 1;
});
