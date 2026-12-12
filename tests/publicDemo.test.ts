import { afterEach, expect, it, vi } from 'vitest';
import { agentSchema } from '@/lib/contracts';
import { compareSample, readSample } from '@/lib/publicDemo/plan';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('reads and compares sample routes offline with neutral history', async () => {
  const fetch = vi.fn(() => { throw new Error('Unexpected request'); });
  vi.stubGlobal('fetch', fetch);
  const result = await readSample(agentSchema.parse({ routeId: 'coral', heightCm: 162, goals: ['stable'] }));
  expect(result.at(-1)).toMatchObject({ type: 'done', requests: 0 });
  const options = result.find(event => event.type === 'candidates')!;
  expect(options.betas[0]).toMatchObject({ engine: 'ts', policy: 'local', heightCm: 162 });
  expect(options.items.every(item => !item.repeat)).toBe(true);
  expect(result.some(event => event.type === 'explanation' && event.en && event.ja)).toBe(true);
  const pair = await compareSample('coral', 162, 180, 1);
  expect([pair.a?.heightCm, pair.b?.heightCm]).toEqual([162, 180]);
  expect(fetch).not.toHaveBeenCalled();
});

it('serves only the cached sample and denies private operations before transport', async () => {
  vi.stubEnv('NEXT_PUBLIC_STATIC_DEMO', '1');
  vi.resetModules();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const api = await import('@/lib/api');
  expect(await api.analyzePhoto('sample')).toMatchObject({ status: 'cached', serverOnly: true });
  for (const job of [
    () => api.admin.snapshot(), () => api.admin.reset(), () => api.admin.undoStuck('example'),
    () => api.postSent('coral', 162, []), () => api.postPreference('example', 'avoid'),
    () => api.analyzePhoto(new Blob()), () => api.readPhotoMarkers(new Blob(), 'nebius', new AbortController().signal),
  ]) await expect(job()).rejects.toThrow('private_api_disabled');
  expect(fetch).not.toHaveBeenCalled();
});
