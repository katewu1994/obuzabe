import { modelHealthy } from '../agent/model';
import type { Health } from '../contracts';
import { hasDijkstra } from '../neo4j/check';
import { configured, transaction } from '../neo4j/driver';
import type { Budget } from './limits';
import { cacheHealthy } from './vision';

export async function health(budget: Budget, checkModel = modelHealthy): Promise<Health> {
  async function measure(probe: () => Promise<boolean>) {
    const start = performance.now();
    const ok = await probe().catch(() => false);
    return { ok, ms: Math.round(performance.now() - start) };
  }
  const [neo4j, agent, vision] = await Promise.all([
    measure(async () => configured() && transaction(budget, hasDijkstra, 7000, true)),
    measure(() => checkModel(budget)), measure(cacheHealthy),
  ]);
  return { neo4j, agent, vision };
}
