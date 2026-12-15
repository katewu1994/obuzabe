import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as preview } from '@/app/api/vision/route';
import { POST as scan } from '@/app/api/vision/markers/route';
import { compactPhoto, preparePreview, samplePreview } from '@/components/setup/photoPreview';
import { ROUTE_IDS, WALL } from '@/lib/wall';
import { isolatedDemo, post, url } from './local';

isolatedDemo();
const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])], { type: 'image/jpeg' });
const upload = () => new Request(url + 'vision', { method: 'POST', body: jpeg });

beforeEach(() => {
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  vi.stubEnv('NEBIUS_API_KEY', 'test-key');
  vi.stubEnv('NEBIUS_VISION_MODEL', 'image-model');
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
  vi.stubGlobal('Image', vi.fn());
  vi.stubGlobal('document', { createElement: vi.fn() });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 986, height: 612, close: vi.fn() })));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('preserves small uploads and resizes large files before sending them to the server', async () => {
  expect(await compactPhoto(jpeg)).toBe(jpeg);
  expect(createImageBitmap).not.toHaveBeenCalled();
  const frame = { width: 3200, height: 2400, close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => frame));
  const canvas = { width: 0, height: 0, getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toBlob: (callback: BlobCallback) => callback(jpeg) };
  vi.stubGlobal('document', { createElement: () => canvas });
  expect(await compactPhoto(new Blob([new Uint8Array(5 * 1024 * 1024)]))).toBe(jpeg);
  expect(canvas).toMatchObject({ width: 1600, height: 1200 });
  expect(frame.close).toHaveBeenCalledOnce();
  await expect(compactPhoto(new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]))).rejects.toThrow('too_large');
});

it('sends the service token only to the internal Python binding', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const token = crypto.randomUUID();
  vi.stubEnv('MOTION_SERVICE_TOKEN', token);
  vi.stubEnv('VISION_SERVICE_URL', 'https://example.org/analyze');
  await preview(upload());
  expect(vi.mocked(fetch).mock.calls[0][1]?.headers).toBeUndefined();
  vi.stubEnv('PYTHON_API_URL', 'https://private.example.org/');
  await preview(upload());
  const [target, init] = vi.mocked(fetch).mock.calls[1];
  expect(String(target)).toBe('https://private.example.org/analyze');
  expect(init?.headers).toEqual({ Authorization: 'Bearer ' + token });
  expect(init?.redirect).toBe('error');
  vi.stubEnv('MOTION_SERVICE_TOKEN', '');
  await preview(upload());
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('shows all checked sample routes without sampling colours or suggesting extra lines in the demo', async () => {
  const sample = await (await preview(post({ sample: true }))).json();
  expect(sample).toMatchObject({ serverOnly: true, status: 'cached' });
  const display = await samplePreview(sample);
  expect(display.holds).toBe(sample.wall.holds);
  expect(new Set(display.holds.map(h => h.route).filter(Boolean))).toEqual(new Set(ROUTE_IDS));
  expect(display.candidates).toEqual([]);
  expect(Image).not.toHaveBeenCalled();
  expect(document.createElement).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('leaves unknown images unanalysed and blocks even an old opt-in request for markers in the demo', async () => {
  const response = await preview(upload());
  const unknown = await response.json();
  expect(unknown).toMatchObject({ serverOnly: true, status: 'not-analyzed', markerProvider: null });
  const display = await preparePreview(jpeg, unknown);
  expect(display).toMatchObject({ serverOnly: true, candidates: [], provider: null, wall: undefined });
  expect(display.image).toBe(jpeg);
  expect(document.createElement).not.toHaveBeenCalled();
  const stale = await scan(new Request(url + 'vision/markers', {
    method: 'POST', body: jpeg, headers: { 'X-Vision-Provider': 'nebius' },
  }));
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ requests: 0, error: 'vision_provider_changed' });
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['balanced', 'full', 'compact'])('displays only the %s service result for a new wall in the demo', async profile => {
  const detector = 'http://127.0.0.1:8000/analyze';
  vi.stubEnv('VISION_SERVICE_URL', detector);
  const sha256 = createHash('sha256').update(new Uint8Array(await jpeg.arrayBuffer())).digest('hex');
  const wall = {
    photo: 'preview', sha256, calibrated: false, pxPerCm: 1, originPx: { x: 0, y: 612 },
    wall: { widthCm: 986, heightCm: 612 }, stats: { autoDetected: 1, manualCorrections: 0 },
    detector: profile,
    holds: [{ ...WALL.holds[0], route: null, routeHoldId: null, manual: false, color: 'grey',
      shape: 'unknown', detectionScore: 0.91, shapeScore: 0.39,
      outlineSource: profile === 'compact' ? 'grabcut' : 'mask-rcnn' }],
  };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(wall));
  const result = await (await preview(upload())).json();
  expect(result).toMatchObject({ serverOnly: true, status: 'analyzed', markerProvider: null, wall });
  const display = await preparePreview(jpeg, { ...result, markerProvider: 'nebius' });
  expect(display).toMatchObject({ serverOnly: true, provider: null, wall, candidates: [] });
  expect(document.createElement).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe(detector);
});

it('retains experimental sample suggestions and the optional scan outside the demo', async () => {
  vi.stubEnv('DEMO_REQUIRE_LLM', 'false');
  const sample = await (await preview(post({ sample: true }))).json();
  const display = await samplePreview(sample);
  expect(display.candidates.length).toBeGreaterThan(0);
  const ctx = {
    drawImage: vi.fn(), fillRect: vi.fn(),
    getImageData: vi.fn(() => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) })),
  };
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ctx, toBlob: (done: (b: Blob) => void) => done(jpeg),
  }) });
  const result = await (await preview(upload())).json();
  expect(await preparePreview(jpeg, result)).toMatchObject({ serverOnly: false, provider: 'nebius' });
  expect(ctx.getImageData).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
