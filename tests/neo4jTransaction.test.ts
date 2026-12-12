import neo4j, { Record as NeoRecord, type Driver } from 'neo4j-driver';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { closeDriver, withGraphRollback } from '@/lib/neo4j/driver';
import { neoPlan } from '@/lib/neo4j/planner';
import { localShortest } from '@/lib/planner/engine/candidates';
import { generateGraph } from '@/lib/planner/stateGen';
import { Budget } from '@/lib/server/limits';
import { emptyMemory } from '@/lib/server/memoryModel';
import type { Profile } from '@/lib/server/profiles';
import { DEFAULT_WEIGHTS } from '@/lib/types';
import { ROUTES } from '@/lib/wall';

const route = ROUTES.coral;
const ctx = { w: DEFAULT_WEIGHTS, personal: emptyMemory().personal, avoid: {}, practice: {} };
let profile: Profile, ids: string[];
beforeAll(() => {
  const graph = generateGraph(route, 162);
  profile = { graph, version: 'mock-version', cached: true };
  const result = localShortest(graph, ctx)(new Map())!;
  ids = [result.start, ...result.path.map(edge => edge.to)];
});

afterEach(async () => {
  await closeDriver();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  { mode: 'parity', disposition: 'rollback', timeout: 30000 },
  { mode: 'rehearsal', disposition: undefined, timeout: 8000 },
  { mode: 'ordinary planning', disposition: undefined, timeout: 8000 },
] as const)('$mode returns a plan and ends its cost writes with the correct transaction disposition',
  async ({ mode, disposition, timeout }) => {
    vi.stubEnv('NEO4J_URI', 'bolt://test.invalid');
    vi.stubEnv('NEO4J_USERNAME', 'mock');
    vi.stubEnv('NEO4J_PASSWORD', 'dummy');
    const run = vi.fn()
      .mockResolvedValueOnce({ records: [new NeoRecord(['version'], [profile.version])] })
      .mockResolvedValueOnce({ records: [] })
      .mockResolvedValueOnce({ records: [new NeoRecord(['ids', 'weight'], [ids, 1])] });
    const commit = vi.fn(), rollback = vi.fn(), close = vi.fn(async () => {});
    const beginTransaction = vi.fn(async () => ({ run, commit, rollback }));
    const session = vi.fn(() => ({ beginTransaction, close }));
    vi.spyOn(neo4j, 'driver').mockReturnValue({ session, close: async () => {} } as unknown as Driver);

    const budget = new Budget();
    const search = () => neoPlan(route, profile, ctx, budget, 1, 1, disposition);
    const betas = await (mode === 'rehearsal' ? withGraphRollback(search) : search());
    expect(betas).toHaveLength(1);
    expect(betas[0].engine).toBe('neo4j');
    expect(session).toHaveBeenCalledWith(expect.objectContaining({ defaultAccessMode: 'WRITE' }));
    expect(beginTransaction).toHaveBeenCalledWith({ timeout });
    expect(run.mock.calls[1][0]).toContain('SET m.cost');
    expect(run.mock.calls[2][0]).toContain('apoc.algo.dijkstra');
    expect(budget.used).toBe(3);
    const dryRun = mode !== 'ordinary planning';
    expect(rollback).toHaveBeenCalledTimes(dryRun ? 1 : 0);
    expect(commit).toHaveBeenCalledTimes(dryRun ? 0 : 1);
    expect(close).toHaveBeenCalledTimes(1);
  });
