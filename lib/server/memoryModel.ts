import { z } from 'zod';
import { preferenceSchema, sentSchema, signature, stuckSchema, undoStuckSchema, type MemorySnapshot } from '../contracts';
import { holdType, parseSignature } from '../planner/signature';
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

function updateSkills(p: Personal, a: Memory['attempts'][number] | Memory['sends'][number]) {
  if ('shapes' in a) {
    for (const sh of new Set(a.shapes)) {
      if (!ROUTES[a.routeId].holds.some(h => h.shape === sh)) throw new RequestError(400, 'invalid_shape');
      p.gripMult[sh] = Math.max(0.7, (p.gripMult[sh] ?? 1) * 0.97);
    }
    p.fear = Math.max(1, p.fear * 0.97);
    return;
  }
  const sig = parseSignature(a.signature);
  const h = ROUTES[a.routeId].holds.find(h => h.id === a.holdId);
  const hand = sig.limb.endsWith('H');
  if (!h || sig.type !== holdType(h) || (hand ? h.usage === 'foot' : h.usage === 'hand'))
    throw new RequestError(400, 'invalid_hold');
  const key = sig.limb + ':' + sig.dir;
  if (a.reason === 'reach') p.reachMult[key] = Math.max(0.8, (p.reachMult[key] ?? 1) * 0.95);
  if (a.reason === 'grip') p.gripMult[h.shape] = Math.min(2, (p.gripMult[h.shape] ?? 1) * 1.15);
  if (a.reason === 'fear') p.fear = Math.min(2, p.fear * 1.15);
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
      updateSkills(s.personal, a);
      s.attempts.push(a);
      break;
    }
    case 'undoStuck': {
      const index = s.attempts.findIndex(a => a.id === change.id);
      if (index < 0) return;
      const [removed] = s.attempts.splice(index, 1);
      if (!s.attempts.some(a => a.signature === removed.signature)) delete s.prefs[removed.signature];
      // Clamped multipliers cannot be inverted. Replay sends and attempts in time order.
      const personal = emptyMemory().personal;
      personal.mobility = s.personal.mobility;
      const history = [...s.attempts, ...s.sends].sort((a, b) => a.at.localeCompare(b.at));
      for (const event of history) updateSkills(personal, event);
      s.personal = personal;
      break;
    }
    case 'sent': {
      const a = change.input;
      if (s.sends.some(t => t.id === a.id)) return;
      updateSkills(s.personal, a);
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

export function snapshot(state: Memory, demo: MemorySnapshot['demo'], remote: boolean, pending: boolean,
  agentProvider: MemorySnapshot['agentProvider']): MemorySnapshot {
  return { demo, agentProvider, pending, storage: remote ? 'neo4j' : 'local', attempts: state.attempts, entries: entries(state),
    sends: state.sends.length, personal: state.personal };
}
