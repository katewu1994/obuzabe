import { GRIP_TIPS, COORD_TIPS, TECHNIQUES } from '../agent/coach';
import { DIR8 } from '../planner/signature';
import { ROUTES } from '../wall';
import type { Query } from './driver';

export async function seedKnowledge(q: Query) {
  for (const route of Object.values(ROUTES)) {
    await q(`MERGE (r:Route {id:$id}) SET r.nameEn=$en,r.nameJa=$ja
      WITH r UNWIND $holds AS h MERGE (n:Hold {uid:h.uid})
      SET n += h MERGE (r)-[:HAS_HOLD]->(n)
      MERGE (s:HoldShape {name:h.shape}) MERGE (n)-[:IS_SHAPE]->(s)`, {
      id: route.id, ...route.name, holds: route.holds.map(h => ({
        uid: route.id + ':' + h.id, x: h.center.x, y: h.center.y, shape: h.shape, grip: h.grip, usage: h.usage,
        isStart: h.isStart, isTop: h.isTop, loadDir: h.loadDir,
      })),
    });
  }
  await q(`UNWIND $tips AS tip MERGE (s:HoldShape {name:tip.shape}) MERGE (g:Grip {key:tip.shape})
    SET g.cueJa=tip.ja,g.cueEn=tip.en MERGE (s)-[:BEST_GRIP]->(g)`, {
    tips: Object.entries(GRIP_TIPS).map(([shape, tip]) => ({ shape, ...tip })),
  });
  const links = [
    ['fear', 'diagonal', COORD_TIPS.barnDoor, 'hand'], ['grip', 'straightArms', COORD_TIPS.lockOff, 'hand'],
    ['fear', 'feetTogether', COORD_TIPS.stance, 'foot'], ['reach', 'feetFirst', COORD_TIPS.highStep, 'hand'],
    ['footwork', 'feetFirst', COORD_TIPS.highStep, 'hand'], ['footwork', 'feetTogether', COORD_TIPS.stance, 'foot'],
  ] as const;
  await q(`UNWIND $tips AS tip MERGE (p:Problem {key:tip.reason}) MERGE (t:Technique {key:tip.key})
    SET t.nameJa=tip.ja,t.nameEn=tip.en,t.cueJa=tip.cue.ja,t.cueEn=tip.cue.en
    MERGE (p)-[:TRY]->(t) WITH t,tip UNWIND tip.keys AS key
    MERGE (s:MoveSignature {key:key}) MERGE (t)-[:FITS]->(s)`, {
    tips: links.map(([reason, id, cue, kind]) => ({ reason, cue, ...TECHNIQUES[id], keys: DIR8.map(dir => kind + '|' + dir) })),
  });
}

export async function coaching(q: Query, moves: { shape: string; signature: string; reason: string }[]) {
  const rows = await q(`UNWIND $moves AS m
    OPTIONAL MATCH (:MoveSignature {key:m.signature})<-[:FITS]-(t:Technique)<-[:TRY]-(:Problem {key:m.reason})
    OPTIONAL MATCH (:HoldShape {name:m.shape})-[:BEST_GRIP]->(g:Grip)
    RETURN m.shape AS shape,m.signature AS signature,g.cueJa AS ja,g.cueEn AS en,t.key AS technique,
      t.cueJa AS cueJa,t.cueEn AS cueEn`, { moves });
  return new Map(rows.map(r => [r.get('shape') + ':' + r.get('signature'), {
    ja: r.get('ja') as string, en: r.get('en') as string, tech: r.get('technique') as string | null,
    cueJa: r.get('cueJa') as string, cueEn: r.get('cueEn') as string,
  }]));
}
