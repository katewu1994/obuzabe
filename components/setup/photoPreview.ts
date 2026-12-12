import type { MarkerProvider, VisionResult } from '@/lib/contracts';
import type { WallTruth } from '@/lib/types';
import type { RouteCandidate } from '@/lib/vision/candidates';
import { PHOTO, ROUTES } from '@/lib/wall';

type Cached = Extract<VisionResult, { status: 'cached' }>;
type Upload = Exclude<VisionResult, Cached>;

function photoCanvas(image: ImageBitmap) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

// Leave room for multipart headers under the default Vercel request limit.
// Preserve small files byte-for-byte so registered photos keep their hash.
export async function compactPhoto(file: Blob) {
  const limit = 4 * 1024 * 1024;
  if (file.size <= limit) return file;
  if (file.size > 2 * limit) throw new Error('too_large');
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { canvas } = photoCanvas(image);
    const result = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!result || result.size > limit) throw new Error('too_large');
    return result;
  } finally {
    image.close();
  }
}

export type PhotoPreview = {
  image: Blob; width: number; height: number;
  candidates: RouteCandidate[];
} & (
  | { serverOnly: true; provider: null; wall?: WallTruth }
  | { serverOnly: false; provider: MarkerProvider | null }
);

/** The registered lines are selected separately. Only the experimental
 * preview offers additional, unregistered suggestions from image colours. */
export async function samplePreview({ serverOnly, wall }: Cached) {
  if (serverOnly) return { holds: wall.holds, candidates: [] };
  const { findRouteCandidates } = await import('@/lib/vision/candidates');
  let holds = wall.holds;
  try {
    const photo = new Image();
    photo.src = PHOTO.href;
    await photo.decode();
    const canvas = document.createElement('canvas');
    canvas.width = photo.naturalWidth;
    canvas.height = photo.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(photo, 0, 0);
      const { reviewNeutralHolds } = await import('@/lib/vision/photoCandidates');
      holds = reviewNeutralHolds(wall, canvas.width, canvas.height,
        () => ctx.getImageData(0, 0, canvas.width, canvas.height));
    }
  } catch { /* Cached geometry remains usable without pixel access. */ }
  return { holds, candidates: findRouteCandidates(holds, wall.wall.heightCm, Object.values(ROUTES)) };
}

export async function preparePreview(file: Blob, result: Upload): Promise<PhotoPreview> {
  const source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const { width, height } = source;
  const wall = result.status === 'analyzed' ? result.wall : undefined;
  try {
    // The server decides for each response, including after a restart.
    // An unanalysed demo photo stays unanalysed, even with a local canvas.
    if (result.serverOnly) {
      return { image: file, width, height, serverOnly: true, provider: null, candidates: [], wall };
    }
    // Display the exact pixels sent on opt-in. Re-encoding removes EXIF.
    const { canvas, ctx } = photoCanvas(source);
    const { photoCandidates } = await import('@/lib/vision/photoCandidates');
    const candidates = photoCandidates(width, height, wall, () => ctx.getImageData(0, 0, canvas.width, canvas.height));
    const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.91));
    if (!image) throw new Error('preview_unavailable');
    return { image, width, height, serverOnly: false, provider: result.markerProvider, candidates };
  } finally {
    source.close();
  }
}
