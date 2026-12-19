import { publicDemo, runSample } from './publicDemo/client';
import { WALL } from './wall';
import type { z } from 'zod';
import type { AgentRequest, ContactTrace, DemoSettings, Health, MarkerProvider, MarkerResult, MemorySnapshot, stuckRequest, VisionResult } from './contracts';
import { LIMBS, type AgentEvent, type Beta, type Mobility, type Shape } from './types';
import { stateUid } from './planner/stateGen';
import type { SharedSplit } from './planner/compare';
import type { RouteId } from './wall';

export type { AgentRequest, VisionResult };
export type CompareResult = {
  a: Beta | null; b: Beta | null; split: number | null; shared: SharedSplit | null;
  blocked: { height: number; hold: string } | null;
};

async function request(path: string, data?: unknown, signal?: AbortSignal) {
  if (publicDemo) throw new Error('private_api_disabled');
  const timeout = AbortSignal.timeout(path === 'agent' ? 60000 : 30000);
  const res = await fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(data instanceof FormData ? { body: data } : data === undefined ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  if (!res.ok) throw new Error('api_' + res.status);
  return res;
}

async function json<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  return (await request(path, data, signal)).json();
}

/** SSE events can straddle chunks, including in the middle of a Japanese character. */
export async function* readEvents(stream: ReadableStream<Uint8Array>): AsyncGenerator<AgentEvent> {
  const reader = stream.getReader(), decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const ev: AgentEvent = JSON.parse(data);
        yield ev;
        if (ev.type === 'error' || ev.type === 'done') return;
      }
      if (done) throw new Error('incomplete_stream');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function* streamAgent(req: AgentRequest, signal?: AbortSignal) {
  if (publicDemo) {
    yield* await runSample({ kind: 'read', input: req }, signal);
    return;
  }
  const res = await request('agent', req, signal);
  if (!res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error('invalid_stream');
  yield* readEvents(res.body);
}

export function planCompare(routeId: RouteId, h1: number, h2: number, ape = 1, signal?: AbortSignal) {
  if (publicDemo) return runSample({ kind: 'compare', input: { routeId, h1, h2, ape } }, signal);
  return json<CompareResult>('compare', { routeId, h1, h2, ape }, signal);
}

export function contactTrace(beta: Beta, mobility: Mobility, end = beta.metrics.steps): ContactTrace {
  const ape = beta.ape ?? 1;
  const profile = `${beta.routeId}:${beta.heightCm}:${ape.toFixed(2)}`;
  const states = [...beta.entry, ...beta.steps.slice(1, end + 1)]
    .map(s => stateUid(profile, LIMBS.map(l => s.after.holds[l])));
  return { ape, mobility, states };
}

export const postStuck = (input: z.infer<typeof stuckRequest>) => json<{ id: string; times: number }>('stuck', input);
export const postPreference = (signature: string, mode: 'avoid' | 'practice') => json('preference', { signature, mode });
export const postSent = (routeId: string, heightCm: number, shapes: Shape[], trace?: ContactTrace) =>
  json('sent', { routeId, heightCm, shapes: [...new Set(shapes)], trace });

export const admin = {
  undoStuck: (id: string) => json<MemorySnapshot>('admin', { action: 'undoStuck', id }),
  snapshot: (signal?: AbortSignal) => json<MemorySnapshot>('admin', { action: 'snapshot' }, signal),
  reset: () => json<MemorySnapshot>('admin', { action: 'reset' }),
  preset: () => json<MemorySnapshot>('admin', { action: 'preset' }),
  setDemo: (patch: Partial<DemoSettings>) => json<MemorySnapshot>('admin', { action: 'settings', patch }),
  health: () => json<Health>('admin', { action: 'health' }),
};

export function analyzePhoto(file: Blob | 'sample') {
  if (publicDemo && file === 'sample') return Promise.resolve<VisionResult>({
    status: 'cached', serverOnly: true, sha256: WALL.sha256, ...WALL.stats, wall: WALL,
  });
  if (file === 'sample') return json<VisionResult>('vision', { sample: true });
  const form = new FormData();
  form.set('file', file);
  return json<VisionResult>('vision', form);
}

export async function readPhotoMarkers(photo: Blob, provider: MarkerProvider, signal: AbortSignal) {
  if (publicDemo) throw new Error('private_api_disabled');
  const res = await fetch('/api/vision/markers', {
    method: 'POST', cache: 'no-store', headers: { 'X-Vision-Provider': provider }, body: photo,
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  if (res.status === 409) return { status: 'changed' } as const;
  if (res.status === 429) return { status: 'limited', seconds: Number(res.headers.get('Retry-After')) || 60 } as const;
  if (!res.ok) throw new Error('marker_request_failed');
  const { markers }: MarkerResult = await res.json();
  return { status: 'done', markers } as const;
}
