import { z } from 'zod';
import { preferenceSchema, sentSchema, signature, stuckSchema, undoStuckSchema, type MemorySnapshot } from '../contracts';
import { summarizeExperience } from '../planner/experience';
import { holdType, parseSignature, REACH_BUCKETS } from '../planner/signature';
import { ShapeSchema, type MemoryEntry, type Personal } from '../types';
import { ROUTES } from '../wall';
import { RequestError } from './limits';

const meta = { id: z.string().min(1), at: z.string().min(1) };
const attempt = stuckSchema.extend(meta);
const send = sentSchema.extend(meta);
const personalSchema = z.object({
  reachMult: z.record(z.string().regex(/^(LH|RH|LF|RF):[a-z-]+$/), z.number().min(0.8).max(1)),
  gripMult: z.partialRecord(ShapeSchema, z.number().min(0.7).max(2)),
  fear: z.number().min(1).max(2), mobility: z.union([z.literal(0.8), z.literal(1), z.literal(1.2)]),
});
export const memorySchema = z.object({
  attempts: z.array(attempt), sends: z.array(send),
  prefs: z.record(signature, preferenceSchema.shape.mode), personal: personalSchema,
});
export type Memory = z.infer<typeof memorySchema>;
export const changeSchema = z.discriminatedUnion('action', [
  undoStuckSchema,
  z.object({ action: z.literal('reset') }),
  z.object({ action: z.literal('stuck'), input: attempt }),
  z.object({ action: z.literal('sent'), input: send }),
  z.object({ action: z.literal('preference'), input: preferenceSchema }),
  z.object({ action: z.literal('mobility'), input: personalSchema.shape.mobility }),
]);
export type Change = z.infer<typeof changeSchema>;
export const emptyMemory = (): Memory => ({
  attempts: [], sends: [], prefs: {}, personal: { reachMult: {}, gripMult: {}, fear: 1, mobility: 1 },
});

export function entries(s: Memory): MemoryEntry[] {
  const groups = new Map<string, MemoryEntry>();
  for (const a of s.attempts) {
    let e = groups.get(a.signature);
    if (!e) {
      e = { signature: a.signature, times: 0, reasons: [], routes: [], mode: s.prefs[a.signature] ?? null,
        lastStep: a.step, lastHoldId: a.holdId };
      groups.set(a.signature, e);
    }
    e.times++;
    if (!e.reasons.includes(a.reason)) e.reasons.push(a.reason);
    if (!e.routes.includes(a.routeId)) e.routes.push(a.routeId);
    e.lastStep = a.step;
    e.lastHoldId = a.holdId;
  }
  return [...groups.values()].sort((a, b) => b.times - a.times);
}

type Attempt = Memory['attempts'][number];
type Event = Attempt | Memory['sends'][number];

function history(s: Memory, extra?: Event) {
  const events = [...s.attempts, ...s.sends];
  if (extra) events.push(extra);
  // Offline writes can arrive after newer events. Neo4j does not guarantee
  // traversal order. Break timestamp ties the same way on every replay.
  return events.sort((a, b) => a.at.localeCompare(b.at)
    || Number('shapes' in a) - Number('shapes' in b) || a.id.localeCompare(b.id));
}

function attemptHold(a: Attempt) {
  const sig = parseSignature(a.signature);
  const h = ROUTES[a.routeId].holds.find(h => h.id === a.holdId);
  const hand = sig.limb.endsWith('H');
  if (!h || sig.type !== holdType(h) || (hand ? h.usage === 'foot' : h.usage === 'hand'))
    throw new RequestError(400, 'invalid_hold');
  return h;
}

function* observations(s: Memory) {
  for (const a of history(s)) {
    if ('shapes' in a) {
      if (a.sequence) yield { moves: a.sequence.moves };
    } else {
      // A failed attempt identifies its last move. The preceding contacts
      // describe how it was approached, not an independently confirmed send.
      const move = a.sequence?.moves.at(-1) ?? { signature: a.signature, shape: attemptHold(a).shape };
      yield { reason: a.reason, moves: [move] };
    }
  }
}

const reachFactor = 0.95;
const reachFloor = 0.8;
const maxMisses = Math.ceil(Math.log(reachFloor) / Math.log(reachFactor));

function reach(signature: string) {
  const { limb, dir, bucket } = parseSignature(signature);
  return { key: limb + ':' + dir, level: REACH_BUCKETS.indexOf(bucket) };
}

function updateSkills(p: Personal, a: Event, misses: Map<string, number[]>) {
  if ('shapes' in a) {
    const moves = a.sequence?.moves;
    const shapes = new Set(moves?.map(m => m.shape) ?? a.shapes);
    // A completion without a confirmed sequence or legacy grip labels
    // increments the send count only.
    if (!shapes.size) return;
    for (const sh of shapes) {
      if (!ROUTES[a.routeId].holds.some(h => h.shape === sh)) throw new RequestError(400, 'invalid_shape');
      p.gripMult[sh] = Math.max(0.7, (p.gripMult[sh] ?? 1) * 0.97);
    }
    p.fear = Math.max(1, p.fear * 0.97);
    // Only a confirmed move of comparable difficulty can restore reach.
    // Take the strongest demonstration once per limb and direction per send.
    const demonstrated = new Map<string, number>();
    for (const move of moves ?? []) {
      const { key, level } = reach(move.signature);
      demonstrated.set(key, Math.max(level, demonstrated.get(key) ?? 0));
    }
    for (const [key, level] of demonstrated) {
      const failed = misses.get(key);
      if (!failed) continue;
      const i = failed.findIndex(bucket => bucket <= level);
      if (i >= 0) failed.splice(i, 1);
    }
    return;
  }
  const h = attemptHold(a);
  if (a.reason === 'reach') {
    const { key, level } = reach(a.signature);
    // Saturate at the existing reach floor. Keep the hardest unresolved
    // misses so several easy moves cannot erase a near-limit reach issue.
    const failed = [...(misses.get(key) ?? []), level].sort((a, b) => b - a);
    misses.set(key, failed.slice(0, maxMisses));
  }
  if (a.reason === 'grip') p.gripMult[h.shape] = Math.min(2, (p.gripMult[h.shape] ?? 1) * 1.15);
  if (a.reason === 'fear') p.fear = Math.min(2, p.fear * 1.15);
}

/** The clamped factors and matched successes cannot be inverted on undo.
 * Validate any new event before committing changes to the saved history. */
function replay(s: Memory, extra?: Event) {
  const personal = emptyMemory().personal;
  personal.mobility = s.personal.mobility;
  const misses = new Map<string, number[]>();
  for (const event of history(s, extra)) updateSkills(personal, event, misses);
  for (const [key, failed] of misses)
    personal.reachMult[key] = Math.max(reachFloor, reachFactor ** failed.length);
  s.personal = personal;
}

/** Replaying the same pending write after an ambiguous commit must not apply skill changes twice. */
export function apply(s: Memory, change: Change) {
  switch (change.action) {
    case 'reset':
      Object.assign(s, emptyMemory());
      break;
    case 'mobility':
      s.personal.mobility = change.input;
      break;
    case 'stuck': {
      const a = change.input;
      if (s.attempts.some(t => t.id === a.id)) return;
      replay(s, a);
      s.attempts.push(a);
      break;
    }
    case 'undoStuck': {
      const index = s.attempts.findIndex(a => a.id === change.id);
      if (index < 0) return;
      const [removed] = s.attempts.splice(index, 1);
      if (!s.attempts.some(a => a.signature === removed.signature)) delete s.prefs[removed.signature];
      replay(s);
      break;
    }
    case 'sent': {
      const a = change.input;
      if (s.sends.some(t => t.id === a.id)) return;
      if (a.sequence || a.shapes.length) replay(s, a);
      s.sends.push(a);
      break;
    }
    case 'preference': {
      const { signature, mode } = change.input;
      if (!s.attempts.some(a => a.signature === signature)) throw new RequestError(404, 'unknown_signature');
      s.prefs[signature] = mode;
      break;
    }
  }
}

/** Build the planner's view from the event log. Do not persist derived
 * evidence alongside the events or apply it twice during offline sync. */
export function learnedPersonal(state: Memory): Personal {
  const experience = summarizeExperience(observations(state));
  return { ...state.personal, ...(experience && { experience }) };
}

export function snapshot(state: Memory, demo: MemorySnapshot['demo'], remote: boolean, pending: boolean,
  agentProvider: MemorySnapshot['agentProvider']): MemorySnapshot {
  return { demo, agentProvider, pending, storage: remote ? 'neo4j' : 'local', attempts: state.attempts, entries: entries(state),
    sends: state.sends.length, personal: learnedPersonal(state) };
}
