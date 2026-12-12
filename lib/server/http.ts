import type { z } from 'zod';
import { acquire, Budget, RequestError } from './limits';

export const noStore = { 'Cache-Control': 'private, no-store' };

export async function readBytes(req: Request | Response, max: number) {
  if (Number(req.headers.get('content-length')) > max) throw new RequestError(413, 'too_large');
  const reader = req.body?.getReader();
  if (!reader) throw new RequestError(400, 'empty_body');
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new RequestError(413, 'too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function json<T>(req: Request, schema: z.ZodType<T>) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    throw new RequestError(415, 'json_required');
  const bytes = await readBytes(req, 16384);
  let input: unknown;
  try { input = JSON.parse(bytes.toString('utf8')); } catch { throw new RequestError(400, 'invalid_json'); }
  const result = schema.safeParse(input);
  if (!result.success) throw new RequestError(400, 'invalid_input');
  return result.data;
}

// Deployment Protection authenticates the single-climber demo. Only the
// current deployment's own HTTPS origins may operate it from a browser.
function allowedRequest(req: Request) {
  const host = (req.headers.get('host') ?? new URL(req.url).host).toLowerCase();
  const origin = req.headers.get('origin');
  const site = req.headers.get('sec-fetch-site');
  if (!host || (site && site !== 'same-origin' && site !== 'none')) return false;
  if (process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'development') {
    const domains = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL];
    if (process.env.VERCEL_ENV === 'production') domains.push(process.env.VERCEL_PROJECT_PRODUCTION_URL);
    return domains.some(domain => domain?.toLowerCase() === host)
      && (origin === null || origin === 'https://' + host);
  }
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
    && (origin === null || origin === 'http://' + host || origin === 'https://' + host);
}

export function endpoint(fn: (req: Request, budget: Budget) => Promise<unknown>) {
  return async (req: Request) => {
    const budget = new Budget(req.signal);
    try {
      if (!allowedRequest(req)) throw new RequestError(403, 'forbidden');
      acquire('api');
      const data = await fn(req, budget);
      if (data instanceof Response) return data;
      return Response.json(data, { headers: { ...noStore, 'X-External-Requests': String(budget.used) } });
    } catch (err) {
      const e = err instanceof RequestError ? err : new RequestError(500, 'server_error');
      if (e.status >= 500) console.error('obuzabe', e.message, 'requests', budget.used);
      const headers = new Headers(noStore);
      if (e.retryAfter) headers.set('Retry-After', String(e.retryAfter));
      return Response.json({ error: e.message, requests: budget.used }, { status: e.status, headers });
    }
  };
}
