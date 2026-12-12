import type { AgentRequest, CompareResult } from '../api';
import type { AgentEvent } from '../types';
import type { RouteId } from '../wall';

export const publicDemo = process.env.NEXT_PUBLIC_STATIC_DEMO === '1';

type Job = { kind: 'read'; input: AgentRequest }
  | { kind: 'compare'; input: { routeId: RouteId; h1: number; h2: number; ape: number } };

export function runSample(job: Job & { kind: 'read' }, signal?: AbortSignal): Promise<AgentEvent[]>;
export function runSample(job: Job & { kind: 'compare' }, signal?: AbortSignal): Promise<CompareResult>;
export async function runSample(job: Job, signal?: AbortSignal) {
  const stop = AbortSignal.timeout(60000);
  const cancel = signal ? AbortSignal.any([signal, stop]) : stop;
  cancel.throwIfAborted();
  const worker = new Worker(new URL('./worker.ts', import.meta.url));
  const { promise, resolve, reject } = Promise.withResolvers<AgentEvent[] | CompareResult>();
  const abort = () => reject(cancel.reason);
  cancel.addEventListener('abort', abort);
  try {
    worker.onerror = worker.onmessageerror = () => reject(new Error('worker_failed'));
    worker.onmessage = ({ data }) => data ? resolve(data) : reject(new Error('planning_failed'));
    worker.postMessage(job);
    return await promise;
  } finally {
    cancel.removeEventListener('abort', abort);
    worker.terminate();
  }
}
