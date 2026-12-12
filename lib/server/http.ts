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

export function endpoint(fn: (req: Request, budget: Budget) => Promise<unknown>) {
  return async (req: Request) => {
    const budget = new Budget(req.signal);
    try {
      // Single-climber demo. Only accept local requests and same-origin browser actions.
      const host = req.headers.get('host') ?? new URL(req.url).host;
      const origin = req.headers.get('origin');
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
        || (origin && origin !== 'http://' + host && origin !== 'https://' + host)
        || req.headers.get('sec-fetch-site') === 'cross-site') throw new RequestError(403, 'forbidden');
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
