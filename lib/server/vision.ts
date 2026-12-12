import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { VisionResult } from '../contracts';
import { WallPreviewSchema, WallTruthSchema } from '../types';
import { WALL } from '../wall';
import { json, readBytes } from './http';
import { backoff, Budget, RequestError } from './limits';
import { markerProvider } from './markers';
import { requireModel } from './ai';

const sample = () => readFile(join(process.cwd(), 'public', 'wall', 'wall.jpg'));
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const maxBytes = 8 * 1024 * 1024;
export async function cacheHealthy() {
  return hash(await sample()) === WALL.sha256 && WallTruthSchema.safeParse(WALL).success;
}

async function photo(req: Request) {
  const type = req.headers.get('content-type') || '';
  if (type.startsWith('application/json')) {
    await json(req, z.strictObject({ sample: z.literal(true) }));
    return sample();
  }
  let buffer = await readBytes(req, maxBytes + 16384);
  if (type.startsWith('multipart/form-data')) {
    const form = await new Response(buffer, { headers: { 'Content-Type': type } }).formData()
      .catch(() => { throw new RequestError(400, 'invalid_form'); });
    const file = form.get('file');
    if (!(file instanceof Blob)) throw new RequestError(400, 'file_required');
    buffer = Buffer.from(await file.arrayBuffer());
  } else if (!type.startsWith('image/')) throw new RequestError(415, 'image_required');
  if (buffer.length > maxBytes) throw new RequestError(413, 'too_large');
  const valid = buffer.subarray(0, 3).toString('hex') === 'ffd8ff' ||
    buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
    (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP');
  if (!valid) throw new RequestError(415, 'unsupported_image');
  return buffer;
}

export async function vision(req: Request, budget: Budget): Promise<VisionResult> {
  const bytes = await photo(req), sha256 = hash(bytes);
  const mode = requireModel() ? { serverOnly: true as const } : {};
  if (sha256 === WALL.sha256) {
    const wall = WallTruthSchema.parse(WALL);
    return { ...mode, status: 'cached', sha256, ...wall.stats, wall };
  }
  const binding = process.env.PYTHON_API_URL?.trim();
  if (binding || process.env.VISION_SERVICE_URL) {
    try {
      const url = binding ? new URL('/analyze', binding) : process.env.VISION_SERVICE_URL!;
      const token = binding ? process.env.MOTION_SERVICE_TOKEN?.trim() : undefined;
      if (binding && !token) throw new Error('vision_config');
      const body = new FormData();
      body.set('file', new Blob([bytes]), 'wall');
      budget.take('vision');
      const response = await fetch(url, {
        method: 'POST', body, redirect: 'error', cache: 'no-store',
        headers: token ? { Authorization: 'Bearer ' + token } : undefined,
        signal: AbortSignal.any([budget.signal, AbortSignal.timeout(10000)]),
      });
      if (response.status === 429) backoff('vision', response.headers.get('retry-after'));
      if (response.ok) {
        const wall = WallPreviewSchema.parse(await response.json());
        if (wall.sha256 === sha256) return { ...mode, status: 'analyzed', sha256, wall, markerProvider: markerProvider() };
      }
    } catch { budget.signal.throwIfAborted(); }
    console.warn('obuzabe vision unavailable', budget.used);
  }
  return { ...mode, status: 'not-analyzed', sha256, markerProvider: markerProvider() };
}
