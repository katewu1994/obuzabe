import { existsSync } from 'node:fs';
import { probeTool } from '../lib/agent/model';
import { Budget, RequestError } from '../lib/server/limits';

// Never enumerate the provider's model catalog. This opt-in probe can bill
// at most once per explicitly configured model and does not edit configuration.
let calls = 0;
async function main() {
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  const key = process.env.NEBIUS_API_KEY?.trim();
  const raw = process.env.NEBIUS_MODEL_CANDIDATES?.trim() || process.env.NEBIUS_MODEL?.trim();
  if (!key || !raw) return 'llm_not_configured';
  const models = [...new Set(raw.split(',').map(v => v.trim()))];
  if (models.length > 3 || models.some(m => !/^[a-zA-Z0-9_./:+-]{1,200}$/.test(m) || m === key || m.startsWith('sk-')))
    return 'invalid_model_list';
  const passed: { model: string; ms: number }[] = [];
  for (const model of models) {
    const budget = new Budget();
    const start = performance.now();
    try {
      if (!await probeTool(budget, model)) return 'llm_not_configured';
      const ms = Math.round(performance.now() - start);
      console.log(model, 'set_weights OK', ms, 'ms');
      passed.push({ model, ms });
    } catch (error) {
      const reason = error instanceof RequestError ? error.message : 'probe_failed';
      console.error(model, reason);
      if (error instanceof RequestError && error.retryAfter) console.error('Retry after', error.retryAfter, 'seconds');
      if (reason === 'rate_limited' || reason === 'auth_failed') return reason;
    } finally {
      calls += budget.used;
    }
  }
  if (!passed.length) return 'no_compatible_model';
  console.log('Fastest valid probe', passed.sort((a, b) => a.ms - b.ms)[0].model);
  return 'complete';
}

main().catch(() => 'probe_failed').then(reason => {
  console.log('Stop reason', reason, '· external requests', calls);
  if (reason !== 'complete') process.exitCode = 1;
});
