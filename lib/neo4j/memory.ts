import { emptyMemory, memorySchema, type Memory } from '../server/memoryModel';
import type { Query } from './driver';

export async function readMemory(q: Query, cid: string) {
  const [row] = await q(`
    MATCH (c:Climber {id: $cid})
    RETURN [(c)-[:HAS_ATTEMPT]->(a:Attempt)-[r:STUCK_ON]->(s:MoveSignature) |
              a {.id,.at,.heightCm,.routeId,reason:r.reason,step:r.step,holdId:r.holdId,signature:s.key}] AS attempts,
           [(c)-[:HAS_SEND]->(b:Send) | b {.id,.at,.heightCm,.routeId,.shapes}] AS sends,
           [(c)-[p:PREFERS]->(s:MoveSignature) | [s.key,p.mode]] AS prefs,
           [(c)-[g:GRIP_SKILL]->(h:HoldShape) | [h.name,g.mult]] AS grip,
           [(c)-[r:REACH_SKILL]->(k:ReachKey) | [k.key,r.mult]] AS reach,
           coalesce(c.fear,1.0) AS fear, coalesce(c.mobility,1.0) AS mobility`, { cid });
  if (!row) return emptyMemory();
  const state = memorySchema.parse({
    attempts: row.get('attempts'), sends: row.get('sends'), prefs: Object.fromEntries(row.get('prefs')),
    personal: { gripMult: Object.fromEntries(row.get('grip')), reachMult: Object.fromEntries(row.get('reach')),
      fear: row.get('fear'), mobility: row.get('mobility') },
  });
  state.attempts.sort((a, b) => a.at.localeCompare(b.at));
  return state;
}

export async function writeMemory(q: Query, cid: string, state: Memory, reset: boolean,
  oldAttempts: number, oldSends: number) {
  if (reset) {
    await q('MATCH (:Climber {id:$cid})-[:HAS_ATTEMPT|HAS_SEND]->(a) DETACH DELETE a', { cid });
    await q('MATCH (:Climber {id:$cid})-[r:PREFERS|GRIP_SKILL|REACH_SKILL|RECOMMENDED]->() DELETE r', { cid });
  }
  await q(`
    MERGE (c:Climber {id:$cid}) SET c.fear=$fear, c.mobility=$mobility
    FOREACH (a IN $attempts |
      MERGE (sig:MoveSignature {key:a.signature})
      MERGE (r:Route {id:a.routeId})
      CREATE (c)-[:HAS_ATTEMPT]->(n:Attempt {id:a.id, at:a.at, routeId:a.routeId, heightCm:a.heightCm})
      CREATE (n)-[:ON]->(r)
      CREATE (n)-[:STUCK_ON {reason:a.reason,step:a.step,holdId:a.holdId}]->(sig))
    FOREACH (b IN $sends |
      MERGE (r:Route {id:b.routeId})
      CREATE (c)-[:HAS_SEND]->(n:Send {id:b.id,at:b.at,routeId:b.routeId,heightCm:b.heightCm,shapes:b.shapes})
      CREATE (n)-[:ON]->(r))
    FOREACH (key IN keys($prefs) |
      MERGE (sig:MoveSignature {key:key})
      MERGE (c)-[p:PREFERS]->(sig) SET p.mode=$prefs[key])
    FOREACH (key IN keys($gripMult) |
      MERGE (h:HoldShape {name:key})
      MERGE (c)-[g:GRIP_SKILL]->(h) SET g.mult=$gripMult[key])
    FOREACH (key IN keys($reachMult) |
      MERGE (k:ReachKey {key:key})
      MERGE (c)-[r:REACH_SKILL]->(k) SET r.mult=$reachMult[key])`, {
    cid, prefs: state.prefs, ...state.personal,
    attempts: state.attempts.slice(reset ? 0 : oldAttempts), sends: state.sends.slice(reset ? 0 : oldSends),
  });
}
