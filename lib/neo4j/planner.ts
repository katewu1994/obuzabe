import { LIMBS, type Beta, type RouteFile } from '../types';
import { stateUid } from '../planner/stateGen';
import { candidates } from '../planner/engine/candidates';
import type { CostCtx } from '../planner/cost';
import type { Profile } from '../server/profiles';
import { Budget, RequestError, serialized } from '../server/limits';
import { transaction, type Query } from './driver';
import { climberId } from './memory';

const moveUid = (from: string, to: string) => from + '>' + to;

/** Snapshot the final reader selection after any replan and motion rerank.
 * MOVE costs are scratch space and can change on the very next search. */
export async function saveRecommendation(budget: Budget, { graph, version }: Profile, beta: Beta,
  mode: 'baseline' | 'avoid' | 'practice' = 'baseline') {
  const pid = graph.profileId, cid = climberId();
  const ids = [...beta.entry, ...beta.steps.slice(1)].map(step =>
    stateUid(pid, LIMBS.map(l => step.after.holds[l])));
  if (beta.engine !== 'neo4j' || !graph.startUids.includes(ids[0]) || !graph.topUids.includes(ids.at(-1)!)
    || ids.slice(1).some((to, i) => !graph.edges[ids[i]]?.some(e => e.to === to))) {
    throw new RequestError(500, 'invalid_recommendation');
  }
  // Allow the remote commit acknowledgement to arrive before reporting a
  // failed save. The agent's overall deadline still bounds this transaction.
  const timeout = process.env.VERCEL === '1' ? 3000 : 650;
  await transaction(budget, async q => {
    const [row] = await q(`MATCH (p:Profile:Obuzabe {id:$pid,version:$version})
      MERGE (c:Climber {id:$cid})
      MERGE (c)-[r:RECOMMENDED {mode:$mode}]->(p)
      SET r.version=$version, r.betaId=$betaId, r.stateIds=$ids, r.prep=$prep,
          r.totalCost=$cost, r.peakBand=$peakBand, r.warningCount=$warningCount,
          r.demandingMoves=$demandingMoves, r.armExtension=$armExtension, r.updatedAt=datetime(),
          r.stable=$stable, r.fatigueCost=$fatigueCost, r.peakArmLoads=$peakArmLoads, r.recoverySteps=$recoverySteps
      RETURN size(r.stateIds) AS saved`, {
      cid, pid, mode, version, betaId: beta.betaId, ids, prep: beta.entry.length - 1, cost: beta.totalCost,
      peakBand: beta.metrics.peakBand, warningCount: beta.metrics.warningCount,
      demandingMoves: beta.metrics.demandingMoves, armExtension: beta.metrics.armExtension,
      stable: !!beta.stable, fatigueCost: beta.metrics.fatigue.cost,
      peakArmLoads: beta.metrics.fatigue.peak, recoverySteps: beta.metrics.fatigue.recovery,
    });
    if (row?.get('saved') !== ids.length) throw new RequestError(503, 'recommendation_not_saved');
  }, timeout);
}

/** The version is written in the same transaction as the graph. Only replace this app's profile. */
export async function ensureGraph(q: Query, route: RouteFile, { graph: g, version }: Profile) {
  const pid = g.profileId;
  const [p] = await q('MERGE (p:Profile:Obuzabe {id:$pid}) RETURN p.version AS version', { pid });
  if (p.get('version') === version) return;
  await q('MATCH (s:State:Obuzabe {profileId:$pid}) DETACH DELETE s', { pid });
  const start = pid + '|Start', top = pid + '|Top';
  const states = Object.values(g.states).map(n => {
    const [lh, rh, lf, rf] = n.h.map(i => typeof i === 'number' ? route.holds[i].id : null);
    const [, , left, right] = n.h;
    return { uid: n.uid, lh, rh, lf, rf,
      groundLX: typeof left === 'number' ? null : left.x, groundRX: typeof right === 'number' ? null : right.x,
      hipX: n.hip.x, hipY: n.hip.y, hipZ: n.hipZ, mobNeed: n.mobNeed, strain: n.strain };
  });
  const moves = Object.values(g.edges).flat().map(({ from, to, fromHold, toHold, tHip, supportGrips, ...features }) => ({
    from, to, props: { ...features, fromHold: fromHold === null ? null : route.holds[fromHold].id, toHold: route.holds[toHold].id,
      supportShapes: supportGrips.map(s => s.shape), supportCosts: supportGrips.map(s => s.cost),
      tHipX: tHip.x, tHipY: tHip.y, uid: moveUid(from, to) },
  }));
  await q(`MATCH (p:Profile:Obuzabe {id:$pid})
    SET p.version=$version
    CREATE (:Start:State:Obuzabe {uid:$start,profileId:$pid})-[:IN_PROFILE]->(p)
    CREATE (:Top:State:Obuzabe {uid:$top,profileId:$pid})-[:IN_PROFILE]->(p)`, { pid, version, start, top });
  for (let i = 0; i < states.length; i += 5000) {
    await q(`MATCH (p:Profile:Obuzabe {id:$pid}) UNWIND $states AS s
      CREATE (n:State:Obuzabe {profileId:$pid})-[:IN_PROFILE]->(p) SET n += s`,
    { pid, states: states.slice(i, i + 5000) });
  }
  const virtual = (from: string, to: string) => ({ from, to, props: { uid: moveUid(from, to), virtual: true, cost: 0 } });
  const edges = [...moves, ...g.startUids.map(v => virtual(start, v)), ...g.topUids.map(v => virtual(v, top))];
  for (let i = 0; i < edges.length; i += 5000) {
    await q(`UNWIND $moves AS m MATCH (a:State:Obuzabe {uid:m.from}), (b:State:Obuzabe {uid:m.to})
      CREATE (a)-[r:MOVE]->(b) SET r += m.props`, { moves: edges.slice(i, i + 5000) });
  }
}

// APOC can walk every MOVE relationship. A blocked edge must outweigh a
// complete simple path, including the cumulative hand-sequence penalties.
const BLOCKED = Number.MAX_SAFE_INTEGER;
const installCosts = `
MATCH (:State:Obuzabe {profileId:$pid})-[m:MOVE]->()
WHERE m.virtual IS NULL
SET m.cost = coalesce($costs[m.uid], $blocked)`;

// Aggregate the update to one row, including when no keys match, so the
// procedure runs exactly once and does not require another round trip.
const applyPenalty = `
MATCH (:State:Obuzabe {profileId:$pid})-[m:MOVE]->()
WHERE m.handKey IN $keys AND m.cost < $blocked
SET m.cost = m.cost * 1.5
WITH count(m) AS updated`;
const search = `
MATCH (s:Start:Obuzabe {profileId:$pid}), (t:Top:Obuzabe {profileId:$pid})
CALL apoc.algo.dijkstra(s,t,'MOVE>','cost') YIELD path, weight
RETURN [n IN nodes(path) | n.uid][1..-1] AS ids, weight LIMIT 1`;

export function neoPlan(route: RouteFile, profile: Profile, ctx: CostCtx, budget: Budget, k = 3, round = 1,
  disposition: 'commit' | 'rollback' = 'commit') {
  const g = profile.graph, pid = g.profileId;
  return serialized('graph:' + pid, () => transaction(budget, async q => {
    await ensureGraph(q, route, profile);
    let installed = false;
    const previous = new Map<string, number>();
    const betas = await candidates(route, g, ctx, k, async (penalties, costs) => {
      if (!installed) {
        // Reset even the omitted edges: another climber may have been able to use them.
        const byUid: Record<string, number> = {};
        for (const [e, cost] of costs) byUid[moveUid(e.from, e.to)] = cost;
        await q(installCosts, { pid, costs: byUid, blocked: BLOCKED });
        installed = true;
      }
      const keys = [...penalties.keys()].filter(key => penalties.get(key) !== previous.get(key));
      const [result] = keys.length
        ? await q(applyPenalty + search, { pid, keys, blocked: BLOCKED })
        : await q(search, { pid });
      for (const key of keys) previous.set(key, penalties.get(key)!);
      if (!result || result.get('weight') >= BLOCKED) return null;
      const ids: string[] = result.get('ids');
      if (!g.startUids.includes(ids[0]) || !g.topUids.includes(ids.at(-1)!)) throw new Error('Invalid path');
      const path = ids.slice(1).map((v, i) => {
        const edge = g.edges[ids[i]].find(e => e.to === v);
        if (!edge || !costs.has(edge)) throw new Error('Invalid move');
        return edge;
      });
      return { start: ids[0], path };
    }, round);
    return betas.map(b => ({ ...b, engine: 'neo4j' as const }));
  }, disposition === 'rollback' ? 30000 : 8000, false, disposition));
}
