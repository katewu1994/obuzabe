import { beforeEach, expect, it, vi } from 'vitest';
import { POST as preview } from '@/app/api/vision/route';
import { POST as scan } from '@/app/api/vision/markers/route';
import { Budget } from '@/lib/server/limits';
import { isolatedDemo, post, url } from './local';

isolatedDemo();
const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])], { type: 'image/jpeg' });
const upload = (headers: Record<string, string> = {}, body: Blob = jpeg) =>
  new Request(url + 'vision/markers', { method: 'POST', body, headers });
const consent = { 'X-Vision-Provider': 'nebius' };
const complete = (content: string, finish_reason = 'stop') =>
  Response.json({ choices: [{ message: { content }, finish_reason }] });

beforeEach(() => {
  vi.stubEnv('NEBIUS_API_KEY', 'test-key');
  vi.stubEnv('NEBIUS_VISION_MODEL', 'image-model');
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

it('previews an upload and scans the sample without sending either to a provider', async () => {
  const response = await preview(upload());
  expect(response.headers.get('X-External-Requests')).toBe('0');
  expect(await response.json()).toEqual({
    status: 'not-analyzed', sha256: expect.any(String), markerProvider: 'nebius',
  });
  expect((await (await preview(post({ sample: true }))).json()).status).toBe('cached');
  vi.stubEnv('NEBIUS_API_KEY', '');
  expect((await (await preview(upload())).json()).markerProvider).toBeNull();
  expect((await scan(upload(consent))).status).toBe(409);
  expect(fetch).not.toHaveBeenCalled();
});

it('requires opt-in to the configured provider, a local origin and a bounded JPEG', async () => {
  expect((await scan(upload())).status).toBe(409);
  expect((await scan(upload({ ...consent, Origin: 'https://example.org' }))).status).toBe(403);
  expect((await scan(post({ sample: true }, consent))).status).toBe(415);
  expect((await scan(upload(consent, jpeg.slice(0, 4, 'image/jpeg')))).status).toBe(415);
  expect((await scan(upload({ ...consent, 'Content-Length': '4194305' }))).status).toBe(413);
  expect((await scan(upload({ 'X-Vision-Provider': 'unknown' }))).status).toBe(409);
  vi.stubEnv('NEBIUS_MODEL', 'text-model');
  vi.stubEnv('NEBIUS_VISION_MODEL', '');
  expect((await scan(upload(consent))).status).toBe(409);
  expect((await (await preview(upload())).json()).markerProvider).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('sends one preview to the Nebius image model and returns only validated markings', async () => {
  vi.stubEnv('NEBIUS_MODEL', 'text-model');
  const markers = ['tape', 'grade', 'start', 'finish'].map((kind, i) => ({
    kind, label: ['red', '4級', 'START', 'TOP'][i], x: 0.5, y: i / 3,
  }));
  vi.mocked(fetch).mockResolvedValueOnce(complete('```json\n' + JSON.stringify({ markers }) + '\n```'));
  const res = await scan(upload(consent));
  expect(res.headers.get('X-External-Requests')).toBe('1');
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(await res.json()).toEqual({ markers });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [dest, options] = vi.mocked(fetch).mock.calls[0];
  expect(dest).toBe('https://api.tokenfactory.nebius.com/v1/chat/completions');
  expect(options).toMatchObject({ redirect: 'error', headers: { Authorization: 'Bearer test-key' } });
  const body = JSON.parse(String(options?.body));
  expect(body.model).toBe('image-model');
  expect(body.messages[0].content[1].image_url.url).toBe(
    'data:image/jpeg;base64,' + Buffer.from(await jpeg.arrayBuffer()).toString('base64'));
});

it('distinguishes no evidence from truncated, malformed or out-of-frame results', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(complete('{"markers":[]}'));
  expect(await (await scan(upload(consent))).json()).toEqual({ markers: [] });
  for (const upstream of [
    complete('{"markers":[]}', 'length'), complete('raw provider details'),
    complete('{"markers":[{"kind":"start","label":"S","x":1.2,"y":0.3}]}'),
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(upstream);
    const res = await scan(upload(consent));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'invalid_markers', requests: 1 });
  }
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('does not retry, fail over or forward an upstream error body', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('private error', { status: 401 }));
  const res = await scan(upload(consent));
  expect(await res.json()).toEqual({ error: 'vision_unavailable', requests: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('honours provider backoff before another paid request', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 120000);
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '20' } }));
  for (const requests of [1, 0]) {
    const res = await scan(upload(consent));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('20');
    expect(await res.json()).toEqual({ error: 'rate_limited', requests });
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(() => new Budget().take('nebius')).toThrow('rate_limited');
});
