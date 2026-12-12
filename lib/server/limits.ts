/** Single-process demo. Counts include failures and every Cypher statement. */
const limits = { api: 120, plan: 24, neo4j: 240, nebius: 30, vision: 10, motion: 48 };
type Service = keyof typeof limits;
type Window = { times: number[]; retryAt: number; alerted: boolean };
const host = globalThis as typeof globalThis & { obuzabeRates?: Map<Service, Window> };
const windows = host.obuzabeRates ??= new Map<Service, Window>();

export class RequestError extends Error {
  constructor(readonly status: number, code: string, readonly retryAfter?: number) { super(code); }
}
function available(service: Service, now: number) {
  const w = windows.get(service) ?? { times: [] as number[], retryAt: 0, alerted: false };
  windows.set(service, w);
  while (w.times.length && now - w.times[0] >= 60000) w.times.shift();
  const until = Math.max(w.retryAt, w.times.length >= limits[service] ? w.times[0] + 60000 : 0);
  if (until > now) throw new RequestError(429, 'rate_limited', Math.ceil((until - now) / 1000));
  return w;
}
export function acquire(...services: Service[]) {
  const now = Date.now();
  // Reserve all applicable windows together. A blocked scan consumes no model quota.
  const availableWindows = services.map(service => available(service, now));
  availableWindows.forEach((w, i) => {
    const service = services[i];
    w.times.push(now);
    const near = w.times.length >= limits[service] * 0.8;
    if (near && !w.alerted) console.warn('obuzabe quota', service, w.times.length, 'per minute');
    w.alerted = near;
  });
}

export function backoff(service: 'nebius' | 'vision' | 'motion', retry: string | null) {
  const w = windows.get(service);
  if (!w) return;
  const date = retry && !Number.isFinite(+retry) ? Date.parse(retry) : 0;
  const until = date || Date.now() + (Number(retry) || 60) * 1000;
  w.retryAt = Math.max(w.retryAt, until);
  return Math.max(1, Math.ceil((w.retryAt - Date.now()) / 1000));
}

export class Budget {
  private counts = { neo4j: 0, nebius: 0, vision: 0, motion: 0 };
  constructor(readonly signal = new AbortController().signal, private readonly operation: 'agent' | 'default' = 'default') {}
  get used() { return Object.values(this.counts).reduce((n, count) => n + count, 0); }
  take(service: keyof Budget['counts'], visionProvider?: 'nebius') {
    this.signal.throwIfAborted();
    // Only a route read has three decision stages. Health checks, CLI probes
    // and manual single-image requests retain their original single-call caps.
    if (this.counts[service] >= { neo4j: 48, nebius: this.operation === 'agent' ? 3 : 1, vision: 1, motion: 2 }[service]) {
      console.warn('obuzabe budget exhausted', service, this.counts[service]);
      throw new RequestError(429, 'budget_exhausted');
    }
    // A scan shares the provider's per-minute limit and backoff but is one HTTP request.
    if (service === 'vision' && visionProvider) acquire(service, visionProvider);
    else acquire(service);
    this.counts[service]++;
  }
}

const shared = globalThis as typeof globalThis & { obuzabeQueues?: Map<string, Promise<void>> };
const queues = shared.obuzabeQueues ??= new Map<string, Promise<void>>();
export async function serialized<T>(key: string, work: () => Promise<T>) {
  const prev = queues.get(key) ?? Promise.resolve();
  const current = prev.then(work);
  const tail = current.then(() => {}, () => {});
  queues.set(key, tail);
  try { return await current; } finally {
    if (queues.get(key) === tail) queues.delete(key);
  }
}
