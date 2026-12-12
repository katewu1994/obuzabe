import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { settingsSchema, type DemoSettings } from '../contracts';
import { configured, transaction, type Query } from '../neo4j/driver';
import { serviceError } from '../neo4j/check';
import { climberId, demoSettings, readMemory, writeMemory } from '../neo4j/memory';
import { agentProvider, requireModel } from './ai';
import { Budget, RequestError, serialized } from './limits';
import { apply, changeSchema, emptyMemory, memorySchema, snapshot, type Change } from './memoryModel';

const fileSchema = z.object({
  cid: z.string(), state: memorySchema, pending: z.array(changeSchema), settings: settingsSchema.partial(),
});
type FileState = z.infer<typeof fileSchema>;

function localPath(cid: string) {
  const name = cid === 'me' ? 'local-memory.json' : 'local-memory-' + cid + '.json';
  return join(/*turbopackIgnore: true*/ process.env.OBUZABE_DATA_DIR ?? join(process.cwd(), 'data'), name);
}

async function load(path: string, cid: string): Promise<FileState> {
  try {
    const file = fileSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    if (file.cid !== cid) throw new Error('Wrong climber');
    return file;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new RequestError(500, 'memory_read_failed');
    return { cid, state: emptyMemory(), pending: [], settings: {} };
  }
}

async function save(path: string, data: FileState) {
  const tmp = path + '.' + randomUUID();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await rename(tmp, path);
}

function settings(stored: Partial<DemoSettings>): DemoSettings {
  return {
    engine: stored.engine ?? (process.env.PLANNER_ENGINE === 'ts' ? 'ts' : 'neo4j'),
    agentMode: requireModel() ? 'llm' : stored.agentMode ?? (process.env.AGENT_MODE === 'local' ? 'local' : 'llm'),
  };
}

async function hosted<T>(budget: Budget, work: (q: Query) => Promise<T>) {
  try {
    return await transaction(budget, work, 7000);
  } catch (err) {
    budget.signal.throwIfAborted();
    if (err instanceof RequestError) throw err;
    console.warn('obuzabe memory unavailable', serviceError(err), budget.used);
    throw new RequestError(503, 'memory_unavailable');
  }
}

export async function getSettings(budget: Budget) {
  const cid = climberId();
  if (process.env.VERCEL === '1') return settings(await hosted(budget, q => demoSettings(q, cid)));
  return settings((await load(localPath(cid), cid)).settings);
}

async function syncMemory(q: Query, cid: string, changes: Change[], pending: Change[] = []) {
  const state = await readMemory(q, cid);
  const previousIds = new Set(state.attempts.map(a => a.id));
  const oldSends = state.sends.length;
  let dirty = false;
  const batch = [...pending, ...changes];
  for (const [index, c] of batch.entries()) {
    if (c.action === 'mobility' && c.input === state.personal.mobility) continue;
    // A prior sync may have committed the undo but lost its acknowledgement.
    // Only a previously validated preference may be stale on replay.
    if (c.action === 'preference' && index < pending.length &&
        !state.attempts.some(a => a.signature === c.input.signature)) continue;
    apply(state, c);
    dirty = true;
  }
  if (dirty) await writeMemory(q, cid, state, batch.some(c => c.action === 'reset'), previousIds, oldSends);
  return state;
}

export function updateMemory(budget: Budget, changes: Change[] = [], patch?: Partial<DemoSettings>) {
  const cid = climberId();
  if (process.env.VERCEL === '1') {
    return hosted(budget, async q => {
      const stored = await demoSettings(q, cid, patch ?? (changes.length ? {} : undefined));
      const state = await syncMemory(q, cid, changes);
      return { ...snapshot(state, settings(stored), true, false, agentProvider()), requiresModel: requireModel() };
    });
  }
  const path = localPath(cid);
  return serialized(path, async () => {
    const data = await load(path, cid);
    if (patch) Object.assign(data.settings, patch);
    // A preference may refer to an attempt that only exists on the server.
    // Validate against the authoritative state, or the local copy when offline.
    const edits = changes.filter(c => c.action !== 'mobility' || c.input !== data.state.personal.mobility);
    let remote = false;
    if (configured()) {
      try {
        const pending = changes.some(c => c.action === 'reset') ? [] : data.pending;
        data.state = await transaction(budget, q => syncMemory(q, cid, changes, pending), 7000);
        data.pending = [];
        remote = true;
      } catch (err) {
        if (err instanceof RequestError && err.status < 429) throw err;
        budget.signal.throwIfAborted();
        console.warn('obuzabe memory unavailable, using local file', serviceError(err), budget.used);
      }
    }
    if (!remote) {
      for (const c of edits) {
        if (c.action === 'undoStuck' && !data.state.attempts.some(a => a.id === c.id)) continue;
        apply(data.state, c);
        if (c.action === 'reset') data.pending = [];
        if (c.action === 'mobility') data.pending = data.pending.filter(x => x.action !== 'mobility');
        data.pending.push(c);
      }
    }
    if (remote || edits.length || patch) await save(path, data);
    return { ...snapshot(data.state, settings(data.settings), remote, data.pending.length > 0, agentProvider()),
      requiresModel: requireModel() };
  });
}

export const eventMeta = (daysAgo = 0) => ({ id: randomUUID(), at: new Date(Date.now() - daysAgo * 86400000).toISOString() });
export function preset(): Change[] {
  const demo = (days: number): Change => ({ action: 'stuck', input: {
    ...eventMeta(days), routeId: 'coral', heightCm: 162, step: 1, holdId: 'C08',
    reason: 'fear', signature: 'RH|up|0.85+|jug',
  } });
  return [{ action: 'reset' }, demo(6), demo(2)];
}
