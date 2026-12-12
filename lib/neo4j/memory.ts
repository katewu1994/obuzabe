import { z } from 'zod';
import { settingsSchema, type DemoSettings } from '../contracts';
import { emptyMemory, memorySchema, type Memory } from '../server/memoryModel';
import type { Query } from './driver';

export function climberId() {
  const fallback = process.env.VERCEL === '1' ? 'hosted-demo' : 'me';
  return z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).parse(process.env.DEMO_CLIMBER_ID || fallback);
}

// The seeded Obuzabe.uid constraint makes the first concurrent MERGE unique.
// A writer increments the revision to lock this climber before reading their
// attempts and skills. An empty patch still locks a memory-only update.
export async function demoSettings(q: Query, cid: string, patch?: Partial<DemoSettings>) {
  const uid = 'demo-settings:' + cid;
  const [row] = await q(patch
    ? `MERGE (d:DemoSettings:Obuzabe {uid:$uid})
       SET d.revision = coalesce(d.revision, 0) + 1, d += $patch
       RETURN d.engine AS engine, d.agentMode AS agentMode`
    : `MATCH (d:DemoSettings:Obuzabe {uid:$uid})
       RETURN d.engine AS engine, d.agentMode AS agentMode`,
  patch ? { uid, patch: settingsSchema.partial().parse(patch) } : { uid });
  return settingsSchema.partial().parse({
    engine: row?.get('engine') ?? undefined, agentMode: row?.get('agentMode') ?? undefined,
  });
}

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
  previousIds: ReadonlySet<string>, oldSends: number) {
  if (reset) {
    await q('MATCH (:Climber {id:$cid})-[:HAS_ATTEMPT|HAS_SEND]->(a) DETACH DELETE a', { cid });
    await q('MATCH (:Climber {id:$cid})-[r:PREFERS|GRIP_SKILL|REACH_SKILL|RECOMMENDED]->() DELETE r', { cid });
  } else {
    // Offline changes can remove an earlier attempt and append a new one in the same batch.
    const currentIds = new Set(state.attempts.map(a => a.id));
    const removed = [...previousIds].filter(id => !currentIds.has(id));
    if (removed.length) {
      await q(`MATCH (:Climber {id:$cid})-[:HAS_ATTEMPT]->(a:Attempt)
        WHERE a.id IN $removed DETACH DELETE a`, { cid, removed });
      await q(`MATCH (:Climber {id:$cid})-[r:PREFERS|GRIP_SKILL|REACH_SKILL]->(n)
        WHERE (type(r) = 'PREFERS' AND NOT n.key IN keys($prefs))
           OR (type(r) = 'GRIP_SKILL' AND NOT n.name IN keys($gripMult))
           OR (type(r) = 'REACH_SKILL' AND NOT n.key IN keys($reachMult))
        DELETE r`, { cid, prefs: state.prefs, gripMult: state.personal.gripMult, reachMult: state.personal.reachMult });
    }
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
    attempts: reset ? state.attempts : state.attempts.filter(a => !previousIds.has(a.id)),
    sends: state.sends.slice(reset ? 0 : oldSends),
  });
}
