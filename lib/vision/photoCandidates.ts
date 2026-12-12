import type { WallTruth } from '../types';
import { findRouteCandidates, type CandidateHold } from './candidates';

// White holds on cool panels often pick up a blue cast. Require a bright
// base in *all* channels so that a blue hold does not become white.
function isWhite(r: number, g: number, b: number) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max >= 190 && min >= 145 && (max - min <= max * 0.20
    || (b >= g && g >= r && max - min <= max * 0.36));
}

// A lightweight fallback for photos without detector output. Only use clear
// colour patches. Shadows and ambiguous pixels stay unlabelled.
const palette = ['', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'white'];
function pigment(r: number, g: number, b: number) {
  if (isWhite(r, g, b)) return 8;
  const v = Math.max(r, g, b), delta = v - Math.min(r, g, b);
  if (v < 65 || delta < 32 || delta < v * 0.30) return 0;
  const hue = (360 + 60 * (v === r ? (g - b) / delta : v === g ? 2 + (b - r) / delta : 4 + (r - g) / delta)) % 360;
  if (hue < 10 || hue >= 350 || (hue > 325 && v < 175)) return 1;
  if (hue < 40) return 2;
  if (hue < 75) return 3;
  if (hue < 178) return 4;
  if (hue < 250) return 5;
  if (hue < 310) return 6;
  return 7;
}

type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>;

/** Recheck grey/blue detections against a central grid, avoiding the outer
 * panel and tolerating the bolt hole. Keep the stored annotations untouched. */
export function reviewNeutralHolds(wall: WallTruth, width: number, height: number, pixels: () => Pixels) {
  let image: Pixels | undefined;
  return wall.holds.map(h => {
    if (!/^(gr[ae]y|blue)$/i.test(h.color)) return h;
    image ??= pixels();
    const x = wall.originPx.x + h.center.x * wall.pxPerCm;
    const y = wall.originPx.y - h.center.y * wall.pxPerCm;
    let white = 0, blue = 0;
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const u = Math.round((x + i * h.w * wall.pxPerCm / 10) * image.width / width);
      const v = Math.round((y + j * h.h * wall.pxPerCm / 10) * image.height / height);
      if (u < 0 || v < 0 || u >= image.width || v >= image.height) continue;
      const index = (v * image.width + u) * 4;
      const r = image.data[index], g = image.data[index + 1], b = image.data[index + 2];
      if (isWhite(r, g, b)) white++;
      else if (b >= 100 && b - r >= b * 0.5 && b - g >= b * 0.2) blue++;
    }
    if (white > 49 / 2) return { ...h, color: 'white' };
    return blue > 49 / 2 ? { ...h, color: 'blue' } : h;
  });
}

/** Four-connected components on a bounded preview, in bottom-left coordinates. */
function colorPatches({ data, width, height }: Pixels): CandidateHold[] {
  const mask = new Uint8Array(width * height);
  // Compare to the surrounding panel. A coloured wall can have almost the
  // same hue as its holds, and small variations can split it into blobs.
  const radius = Math.max(2, Math.round(height * 0.04)), diagonal = Math.round(radius * 0.707);
  const offsets = [radius, -radius, radius * width, -radius * width,
    diagonal * (width + 1), -diagonal * (width + 1), diagonal * (width - 1), -diagonal * (width - 1)];
  for (let i = 0; i < mask.length; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const code = pigment(r, g, b);
    if (!code) continue;
    let contrast = 0;
    for (const offset of offsets) {
      const j = i + offset;
      if (j < 0 || j >= mask.length || Math.abs(j % width - i % width) > radius) continue;
      if (Math.max(Math.abs(r - data[j * 4]), Math.abs(g - data[j * 4 + 1]), Math.abs(b - data[j * 4 + 2])) > 40) contrast++;
    }
    if (contrast >= 5) mask[i] = code;
  }

  const stack = new Int32Array(mask.length);
  const holds: CandidateHold[] = [];
  let size = 0;
  function visit(index: number, code: number) {
    if (mask[index] !== code) return;
    mask[index] = 0;
    stack[size++] = index;
  }
  for (let i = 0; i < mask.length; i++) {
    const code = mask[i];
    if (!code) continue;
    let left = width, right = 0, top = height, bottom = 0, area = 0;
    visit(i, code);
    while (size) {
      const p = stack[--size], x = p % width, y = Math.floor(p / width);
      area++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (x > 0) visit(p - 1, code);
      if (x + 1 < width) visit(p + 1, code);
      if (y > 0) visit(p - width, code);
      if (y + 1 < height) visit(p + width, code);
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (area < Math.max(12, height * height * 0.00012) || area < w * h * 0.35
      || Math.max(w, h) > height * 0.16 || Math.max(w, h) > 4 * Math.min(w, h)) continue;
    // Discard outlines and coloured shadows around a different object.
    let inside = 0;
    for (const dx of [0.3, 0.5, 0.7]) for (const dy of [0.3, 0.5, 0.7]) {
      const k = 4 * (Math.floor(top + h * dy) * width + Math.floor(left + w * dx));
      if (pigment(data[k], data[k + 1], data[k + 2]) === code) inside++;
    }
    if (inside < 5) continue;
    holds.push({ id: String(i), color: palette[code], w, h, route: null,
      center: { x: left + w / 2, y: height - top - h / 2 } });
    // Dense textures are poor evidence of holds and expensive to group.
    if (holds.length > 512) return [];
  }
  return holds;
}

/** Return paths in the original image's pixel coordinates, y up. The optional
 * service uses cm relative to the wall's origin, not the corner of the image. */
export function photoCandidates(width: number, height: number, wall: WallTruth | undefined, pixels: () => Pixels) {
  if (wall?.holds.length && wall.pxPerCm > 0 && wall.wall.heightCm > 0) {
    const { originPx, pxPerCm } = wall;
    const reviewed = reviewNeutralHolds(wall, width, height, pixels);
    const floorY = height - originPx.y;
    const holds = reviewed.map(({ id, center, w, h, color, route, shape }) => ({
      id, color, route, shape, w: w * pxPerCm, h: h * pxPerCm,
      center: { x: originPx.x + center.x * pxPerCm, y: floorY + center.y * pxPerCm },
    })).filter(({ center }) => center.x >= 0 && center.x <= width && center.y >= 0 && center.y <= height);
    return findRouteCandidates(holds, wall.wall.heightCm * pxPerCm, [], floorY);
  }
  const image = pixels();
  const sx = width / image.width, sy = height / image.height;
  return findRouteCandidates(colorPatches(image).map(h => ({
    ...h, w: h.w * sx, h: h.h * sy, center: { x: h.center.x * sx, y: h.center.y * sy },
  })), height);
}
