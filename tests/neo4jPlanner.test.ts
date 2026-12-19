import { Record as NeoRecord } from 'neo4j-driver';
import { afterEach, expect, it, vi } from 'vitest';
import * as db from '@/lib/neo4j/driver';
import { neoPlan, saveRecommendation } from '@/lib/neo4j/planner';
import { goalWeights } from '@/lib/planner/cost';
import { candidates, stableCosts } from '@/lib/planner/engine/candidates';
import { dijkstra } from '@/lib/planner/engine/tsEngine';
import { generateGraph } from '@/lib/planner/stateGen';
import { Budget } from '@/lib/server/limits';
import { emptyMemory } from '@/lib/server/memoryModel';
import { ROUTES } from '@/lib/wall';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('installs the eligible costs once, then only updates penalties between APOC searches', async () => {
  const route = ROUTES.coral, graph = generateGraph(route, 162);
  const profile = { graph, cached: true, version: 'cached' };
  const ctx = { w: goalWeights(['stable']), personal: emptyMemory().personal, avoid: {}, practice: {} };
  const eligible = stableCosts(graph, ctx);
  const local = await candidates(route, graph, ctx, 2);
  expect(local.length).toBeGreaterThan(0);
  const edges = Object.values(graph.edges).flat();
  const calls: string[] = [];
  let costs: Record<string, number> = {};
  vi.spyOn(db, 'transaction').mockImplementation(async (_, run) => run(async (statement, params) => {
    if (statement.includes('RETURN p.version')) return [new NeoRecord(['version'], [profile.version])];
    if (params?.costs) {
      calls.push('install');
      expect(statement).toContain('m.virtual IS NULL');
      expect(statement).toContain('coalesce($costs[m.uid], $blocked)');
      expect(params.blocked).toBeGreaterThan(1000 * 1.5 ** 5 * Object.keys(graph.states).length);
      costs = { ...(params.costs as Record<string, number>) };
      expect(Object.keys(costs).length).toBeLessThan(edges.length);
      expect(costs).toEqual(Object.fromEntries([...eligible].map(([e, cost]) => [e.from + '>' + e.to, cost])));
      return [];
    }
    if (Array.isArray(params?.keys)) {
      calls.push('penalty');
      expect(statement).toContain('WITH count(m)');
      for (const e of edges) {
        const uid = e.from + '>' + e.to;
        if (uid in costs && params.keys.includes(e.handKey)) costs[uid] *= 1.5;
      }
    }
    calls.push('search');
    expect(statement).toContain('apoc.algo.dijkstra');
    // Stand in for the procedure using only the weights sent to the transaction.
    const weight = (e: typeof edges[number]) => costs[e.from + '>' + e.to] ?? Infinity;
    const path = dijkstra(graph, weight)!;
    const ids = [path.start, ...path.path.map(e => e.to)];
    return [new NeoRecord(['ids', 'weight'], [ids, path.path.reduce((n, e) => n + weight(e), 0)])];
  }));
  const remote = await neoPlan(route, profile, ctx, new Budget(), 2);
  expect(remote).toEqual(local.map(b => ({ ...b, engine: 'neo4j' })));
  expect(calls.slice(0, 4)).toEqual(['install', 'search', 'penalty', 'search']);
  expect(calls.filter(c => c === 'install')).toHaveLength(1);

  // The final choice may differ from the first search after numerical refinement.
  const chosen = remote.at(-1)!;
  const write = vi.fn<db.Query>(async (statement, params) => {
    expect(statement).toContain('MERGE (c)-[r:RECOMMENDED');
    expect(statement).toContain('version:$version');
    expect(params).toMatchObject({ pid: graph.profileId, version: profile.version, betaId: chosen.betaId,
      cost: chosen.totalCost, mode: 'practice', prep: chosen.entry.length - 1,
      peakBand: chosen.metrics.peakBand, warningCount: chosen.metrics.warningCount,
      demandingMoves: chosen.metrics.demandingMoves, armExtension: chosen.metrics.armExtension,
      fatigueCost: chosen.metrics.fatigue.cost, peakArmLoads: chosen.metrics.fatigue.peak,
      recoverySteps: chosen.metrics.fatigue.recovery });
    const ids = params!.ids as string[];
    expect(ids).toHaveLength(chosen.entry.length + chosen.steps.length - 1);
    expect(graph.startUids).toContain(ids[0]);
    expect(graph.topUids).toContain(ids.at(-1));
    expect(ids.slice(chosen.entry.length).map((to, i) =>
      graph.edges[ids[i + chosen.entry.length - 1]].find(e => e.to === to)?.signature))
      .toEqual(chosen.steps.slice(1).map(step => step.signature));
    return [new NeoRecord(['saved'], [ids.length])];
  });
  vi.mocked(db.transaction).mockImplementation(async (_, run) => run(write));
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('DEMO_CLIMBER_ID', '');
  await saveRecommendation(new Budget(), profile, chosen, 'practice');
  expect(vi.mocked(db.transaction).mock.calls.at(-1)?.[2]).toBe(3000);
  expect(write.mock.calls[0][1]?.cid).toBe('hosted-demo');
  await expect(saveRecommendation(new Budget(), profile, local[0])).rejects.toThrow('invalid_recommendation');
  expect(write).toHaveBeenCalledTimes(1);
  write.mockResolvedValueOnce([]);
  await expect(saveRecommendation(new Budget(), profile, chosen)).rejects.toThrow('recommendation_not_saved');
});
