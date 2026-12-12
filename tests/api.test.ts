import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { POST as admin } from '@/app/api/admin/route';
import { POST as agent } from '@/app/api/agent/route';
import { GET as memory } from '@/app/api/memory/route';
import { POST as stuck } from '@/app/api/stuck/route';
import { POST as sent } from '@/app/api/sent/route';
import { POST as preference } from '@/app/api/preference/route';
import { POST as vision } from '@/app/api/vision/route';
import { readEvents } from '@/lib/api';
import { Budget, RequestError, backoff } from '@/lib/server/limits';
import { apply, emptyMemory } from '@/lib/server/memoryModel';
import { WALL } from '@/lib/wall';
import { isolatedDemo, post, url } from './local';

isolatedDemo();
const signature = 'LF|up-left|<0.7|jug';
const attempt = { signature, routeId: 'coral', step: 9, heightCm: 162, holdId: 'C08', reason: 'reach' } as const;

it('allows only the deployed HTTPS origins and separates production from previews', async () => {
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('VERCEL_URL', 'build.vercel.app');
  vi.stubEnv('VERCEL_BRANCH_URL', 'branch.vercel.app');
  vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'demo.example.org');
  const check = async (host: string, origin = 'https://' + host, site = 'same-origin') =>
    (await vision(post({ sample: true }, { host, origin, 'Sec-Fetch-Site': site }))).status;
  for (const host of ['build.vercel.app', 'branch.vercel.app', 'demo.example.org']) {
    expect(await check(host)).toBe(200);
  }
  for (const host of ['localhost', 'other.vercel.app', 'demo.example.org.invalid']) {
    expect(await check(host)).toBe(403);
  }
  expect(await check('demo.example.org', 'http://demo.example.org')).toBe(403);
  expect(await check('demo.example.org', 'https://build.vercel.app')).toBe(403);
  expect(await check('demo.example.org', undefined, 'cross-site')).toBe(403);
  vi.stubEnv('VERCEL_ENV', 'preview');
  expect(await check('demo.example.org')).toBe(403);
  expect(await check('build.vercel.app')).toBe(200);
  vi.stubEnv('VERCEL', '');
  expect(await check('build.vercel.app')).toBe(403);
});

it('rejects cross-origin actions, invalid content types, oversized bodies and unknown fields', async () => {
  const denied: Record<string, string>[] = [{ Origin: 'https://example.org' }, { host: 'example.org' }];
  for (const headers of denied) {
    expect((await admin(post({ action: 'reset' }, headers))).status).toBe(403);
  }
  expect((await admin(post({}, { 'Content-Type': 'text/plain' }))).status).toBe(415);
  expect((await admin(post('x'.repeat(16384)))).status).toBe(413);
  for (const data of [{ routeId: 'fake' }, { heightCm: 210 }, { ape: 0.5 }, { cid: 'someone' },
    { choice: { mode: 'avoid', signature: 'bad' } }]) {
    expect((await agent(post({ routeId: 'coral', heightCm: 162, ...data }))).status).toBe(400);
  }
  expect((await stuck(post({ ...attempt, holdId: 'S01' }))).status).toBe(400);
  expect((await preference(post({ signature, mode: 'avoid' }))).status).toBe(404);
});

it('serializes concurrent records, persists preferences and sends, and isolates climbers', async () => {
  const writes = await Promise.all([1, 2, 3].map(async () => (await (await stuck(post(attempt))).json()).times));
  expect(writes.sort()).toEqual([1, 2, 3]);
  expect((await preference(post({ signature, mode: 'practice' }))).status).toBe(200);
  const res = await memory(new Request(url));
  expect(res.headers.get('Cache-Control')).toContain('no-store');
  expect(res.headers.get('X-External-Requests')).toEqual('0');
  expect(await res.json()).toMatchObject({ entries: [{ times: 3, mode: 'practice' }], storage: 'local' });
  expect((await sent(post({ routeId: 'coral', heightCm: 162, shapes: ['jug', 'jug'] }))).status).toBe(200);
  const snap = await (await admin(post({ action: 'settings', patch: { engine: 'neo4j' } }))).json();
  expect(snap.personal.reachMult['LF:up-left']).toBeCloseTo(0.95 ** 3);
  expect(snap.personal.gripMult.jug).toBeCloseTo(0.97);
  expect(snap.sends).toBe(1);
  vi.stubEnv('DEMO_CLIMBER_ID', 'second');
  expect(await (await memory(new Request(url))).json()).toMatchObject({ entries: [] });
  vi.stubEnv('DEMO_CLIMBER_ID', 'test');
  expect(await (await admin(post({ action: 'snapshot' }))).json()).toEqual(snap);
  const reset = await (await admin(post({ action: 'reset' }))).json();
  expect(reset).toMatchObject({ sends: 0, attempts: [], personal: emptyMemory().personal, demo: { engine: 'neo4j' } });
  const demo = await (await admin(post({ action: 'preset' }))).json();
  expect(demo.entries).toMatchObject([{ times: 2, signature: 'RH|up|0.85+|jug',
    reasons: ['fear'], lastStep: 1, lastHoldId: 'C08' }]);
  expect(demo.personal.fear).toBeCloseTo(1.15 ** 2);
});

it('undoes only the selected stuck record and keeps the remaining history after a reload', async () => {
  const first = await (await stuck(post(attempt))).json();
  const second = await (await stuck(post({ ...attempt, reason: 'fear' }))).json();
  expect(first.id).toBeTruthy();
  expect(second.id).not.toBe(first.id);
  await preference(post({ signature, mode: 'practice' }));
  await sent(post({ routeId: 'coral', heightCm: 162, shapes: ['jug'] }));
  const undo = (id: string) => admin(post({ action: 'undoStuck', id }));
  expect((await undo('')).status).toBe(400);
  vi.stubEnv('DEMO_CLIMBER_ID', 'second');
  expect((await (await undo(first.id)).json()).attempts).toEqual([]);
  vi.stubEnv('DEMO_CLIMBER_ID', 'test');
  const snapshot = () => admin(post({ action: 'snapshot' })).then(r => r.json());
  expect((await snapshot()).attempts).toHaveLength(2);
  const result = await (await undo(first.id)).json();
  expect(result).toMatchObject({
    attempts: [{ id: second.id }], sends: 1, entries: [{ times: 1, reasons: ['fear'], mode: 'practice' }],
    personal: { fear: 1.15 * 0.97, gripMult: { jug: 0.97 } },
  });
  expect(result.personal.reachMult).toEqual({});
  expect(await (await undo(first.id)).json()).toEqual(result);
  expect(await snapshot()).toEqual(result);
  await undo(second.id);
  expect(await snapshot()).toMatchObject({ entries: [], attempts: [], sends: 1, personal: { fear: 1 } });
  await stuck(post(attempt));
  expect((await snapshot()).entries[0].mode).toBeNull();
});

it('replays capped skills with interleaved sends and preserves mobility on undo', () => {
  const state = emptyMemory();
  apply(state, { action: 'mobility', input: 1.2 });
  for (let i = 0; i < 8; i++) {
    apply(state, { action: 'stuck', input: { ...attempt, id: String(i), at: String(i), reason: 'grip' } });
  }
  apply(state, { action: 'sent', input: { id: 'sent', at: '8', routeId: 'coral', heightCm: 162, shapes: ['jug'] } });
  apply(state, { action: 'stuck', input: { ...attempt, id: 'fear', at: '9', reason: 'fear' } });
  apply(state, { action: 'undoStuck', id: '3' });
  expect(state.personal).toEqual({ mobility: 1.2, fear: 1.15, reachMult: {}, gripMult: { jug: 2 * 0.97 } });
});

it('locks live decisions without overwriting a saved local preference', async () => {
  await admin(post({ action: 'settings', patch: { agentMode: 'local' } }));
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  expect(await (await admin(post({ action: 'snapshot' }))).json()).toMatchObject({
    requiresModel: true, demo: { agentMode: 'llm' },
  });
  expect((await admin(post({ action: 'settings', patch: { agentMode: 'local' } }))).status).toBe(409);
  vi.stubEnv('DEMO_REQUIRE_LLM', 'false');
  expect(await (await admin(post({ action: 'snapshot' }))).json()).toMatchObject({ demo: { agentMode: 'local' } });
});

it('refuses to overwrite corrupt local history', async () => {
  const file = join(process.env.OBUZABE_DATA_DIR!, 'local-memory-test.json');
  await writeFile(file, '{');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const result = await stuck(post(attempt));
  expect(result.status).toBe(500);
  expect(await readFile(file, 'utf8')).toBe('{');
  expect(log).toHaveBeenCalledWith('obuzabe', 'memory_read_failed', 'requests', 0);
});

it('deduplicates a replayed event and caps personalized factors', () => {
  const state = emptyMemory();
  const event = { action: 'stuck', input: { ...attempt, id: 'attempt-1', at: '2026-01-01' } } as const;
  apply(state, event);
  apply(state, event);
  expect(state.attempts).toHaveLength(1);
  for (const reason of ['reach', 'fear', 'grip'] as const) for (let i = 0; i < 10; i++)
    apply(state, { action: 'stuck', input: { ...event.input, id: reason + i, reason } });
  expect(state.personal).toMatchObject({ fear: 2, reachMult: { 'LF:up-left': 0.8 }, gripMult: { jug: 2 } });
});

it('matches the demo by bytes, keeps unknown photos distinct and checks size and format', async () => {
  const sample = await (await vision(post({ sample: true }))).json();
  expect(sample).toMatchObject({ sha256: WALL.sha256, status: 'cached', ...WALL.stats });
  const photo = await readFile('public/wall/wall.jpg');
  const form = new FormData();
  form.set('file', new Blob([photo]), 'renamed.jpg');
  const upload = (body: BodyInit) => vision(new Request(url, { method: 'POST', body }));
  expect(await (await upload(form)).json()).toEqual(sample);
  const image = (bytes: BlobPart) => upload(new Blob([bytes], { type: 'image/jpeg' }));
  expect((await (await image(photo.subarray(0, 100))).json()).status).toBe('not-analyzed');
  expect((await image('bad')).status).toBe(415);
  expect((await image(new Uint8Array(8 * 1024 * 1024 + 1))).status).toBe(413);
});

it('decodes UTF-8 across chunk boundaries and rejects an interrupted SSE stream', async () => {
  const event = { type: 'plan', text: { ja: '姿勢', en: 'Pose' } };
  const stream = (tail: string) => new ReadableStream<Uint8Array>({ start(c) {
    const text = 'data: ' + JSON.stringify(event) + '\r\n\r\n' + tail;
    for (const b of new TextEncoder().encode(text)) c.enqueue(Uint8Array.of(b));
    c.close();
  } });
  const read = async (tail: string) => {
    const out = [];
    for await (const e of readEvents(stream(tail))) out.push(e);
    return out;
  };
  expect(await read('data: {"type":"done"}\n\n')).toEqual([event, { type: 'done' }]);
  await expect(read('')).rejects.toThrow('incomplete_stream');
});

it('stops before exceeding request limits, after cancellation and during provider backoff', () => {
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const budget = new Budget();
  budget.take('nebius');
  expect(() => budget.take('nebius')).toThrow('budget_exhausted');
  expect(budget.used).toBe(1);
  expect(log).toHaveBeenCalledWith('obuzabe budget exhausted', 'nebius', 1);
  const cancelled = new Budget(AbortSignal.abort());
  expect(() => cancelled.take('vision')).toThrow();
  expect(cancelled.used).toBe(0);
  backoff('nebius', '15');
  expect(() => new Budget().take('nebius')).toThrow(RequestError);
});
