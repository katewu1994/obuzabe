import { z } from 'zod';
import { settingsSchema, type DemoSettings } from '../contracts';
import { parseSignature } from '../planner/signature';
import { emptyMemory, memorySchema, type Memory } from '../server/memoryModel';
import { LIMBS } from '../types';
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

type Experience = 'ATTEMPTED' | 'COMPLETED';

// Legacy events and unconfirmed sends have no sequence. Omit the key, as in
// local JSON. STUCK_ON still identifies the one failed step in an attempt.
function eventProjection(rel: Experience) {
  const fields = '.id,.at,.heightCm,.routeId,' + (rel === 'ATTEMPTED'
    ? 'reason:r.reason,step:r.step,holdId:r.holdId,signature:s.key' : '.shapes');
  return `CASE WHEN n.ape IS NULL THEN n {${fields}}
    ELSE n {${fields}, sequence:n {.ape,.mobility,
      moves:[(n)-[e:${rel}]->(t:MoveSignature) |
        e {.step,.holdId,.shape,from:e.fromUid,to:e.toUid,signature:t.key}]}} END`;
}

export async function readMemory(q: Query, cid: string) {
  const [row] = await q(`
    MATCH (c:Climber {id: $cid})
    RETURN [(c)-[:HAS_ATTEMPT]->(n:Attempt)-[r:STUCK_ON]->(s:MoveSignature) |
              ${eventProjection('ATTEMPTED')}] AS attempts,
           [(c)-[:HAS_SEND]->(n:Send) | ${eventProjection('COMPLETED')}] AS sends,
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
  // Cypher does not guarantee the order of either relationship traversal.
  for (const events of [state.attempts, state.sends]) {
    events.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    for (const event of events) event.sequence?.moves.sort((a, b) => a.step - b.step);
  }
  return state;
}

// Retain the original state IDs even if a profile is later rebuilt. Expose
// the three fixed contacts directly, preserving which limb held each one.
function eventParams({ sequence, ...event }: Memory['attempts'][number] | Memory['sends'][number]) {
  if (!sequence) return event;
  const moves = sequence.moves.map(({ signature, step, from, to, holdId, shape }) => {
    const { limb, dir } = parseSignature(signature);
    const contacts = from.split('|').slice(1);
    const support = LIMBS.flatMap((l, i) => l === limb ? [] : [l + ':' + contacts[i]]);
    return { signature, step, props: { fromUid: from, toUid: to, holdId, shape, limb, direction: dir,
      fromHold: contacts[LIMBS.indexOf(limb)], support } };
  });
  return { ...event, sequence: { ...sequence, moves } };
}

// At most 128 ordered edges per verified event, in the same write as the
// parent. Repeated signatures at different steps must retain separate edges.
function writeSequence(rel: Experience) {
  return `FOREACH (m IN coalesce(a.sequence.moves, []) |
    MERGE (t:MoveSignature {key:m.signature})
    MERGE (n)-[e:${rel} {step:toInteger(m.step)}]->(t)
    SET e += m.props)`;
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
      MERGE (c)-[:HAS_ATTEMPT]->(n:Attempt {id:a.id})
      SET n.at=a.at, n.routeId=a.routeId, n.heightCm=toInteger(a.heightCm),
          n.ape=a.sequence.ape, n.mobility=a.sequence.mobility
      MERGE (n)-[:ON]->(r)
      MERGE (n)-[f:STUCK_ON]->(sig)
      SET f.reason=a.reason, f.step=toInteger(a.step), f.holdId=a.holdId
      ${writeSequence('ATTEMPTED')})
    FOREACH (a IN $sends |
      MERGE (r:Route {id:a.routeId})
      MERGE (c)-[:HAS_SEND]->(n:Send {id:a.id})
      SET n.at=a.at, n.routeId=a.routeId, n.heightCm=toInteger(a.heightCm), n.shapes=a.shapes,
          n.ape=a.sequence.ape, n.mobility=a.sequence.mobility
      MERGE (n)-[:ON]->(r)
      ${writeSequence('COMPLETED')})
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
    attempts: (reset ? state.attempts : state.attempts.filter(a => !previousIds.has(a.id))).map(eventParams),
    sends: state.sends.slice(reset ? 0 : oldSends).map(eventParams),
  });
}
