import truthJson from '@/data/truth/wall.json';
import detections from '@/data/wall/wall.refined.json';
import coralJson from '@/data/routes/coral.json';
import slateJson from '@/data/routes/slate.json';
import blushJson from '@/data/routes/blush.json';
import jadeJson from '@/data/routes/jade.json';
import goldJson from '@/data/routes/gold.json';
import rubyJson from '@/data/routes/ruby.json';
import type { Hold, RouteFile, Vec, WallHold, WallTruth } from './types';

if (detections.sha256 !== truthJson.sha256) throw new Error('Wall photo and detection cache do not match');
export const WALL = {
  ...truthJson, stats: { ...truthJson.stats, autoDetected: detections.holds.length },
} as WallTruth;
export const ROUTES = {
  coral: coralJson as RouteFile,
  slate: slateJson as RouteFile,
  blush: blushJson as RouteFile,
  jade: jadeJson as RouteFile,
  gold: goldJson as RouteFile,
  ruby: rubyJson as RouteFile,
};
export type RouteId = keyof typeof ROUTES;
export const ROUTE_IDS = Object.keys(ROUTES) as RouteId[];
export const isRouteId = (s: string): s is RouteId => (ROUTE_IDS as readonly string[]).includes(s);

/** Wall height used to flip y (cm, y-up) into SVG space (y-down). */
export const WALL_H = WALL.wall.heightCm;
export const WALL_W = WALL.wall.widthCm;
export const sy = (y: number) => WALL_H - y;
export const toSvg = (p: Vec) => ({ x: p.x, y: WALL_H - p.y });

/** Photo placement in wall cm (same mapping the annotation used). */
export const PHOTO = {
  href: '/wall/wall.jpg',
  widthPx: 986,
  heightPx: 612,
  get x() { return -WALL.originPx.x / WALL.pxPerCm; },
  get yTop() { return WALL_H - WALL.originPx.y / WALL.pxPerCm; },
  get w() { return this.widthPx / WALL.pxPerCm; },
  get h() { return this.heightPx / WALL.pxPerCm; },
};

/** Panels of the simulated wall (cm, y-up), traced from the photo. */
export const PANELS: { pts: Vec[]; tone: number }[] = [
  { pts: [{ x: 0, y: 0 }, { x: 359.4, y: 0 }, { x: 359.4, y: 442.7 }, { x: 0, y: 442.7 }], tone: 0 },
  { pts: [{ x: 359.4, y: 0 }, { x: 380, y: 168 }, { x: 452, y: 461 }, { x: 365, y: 453 }, { x: 359.4, y: 442.7 }], tone: 1 },
  { pts: [{ x: 359.4, y: 0 }, { x: 721, y: 0 }, { x: 748, y: 453 }, { x: 452, y: 453 }, { x: 380, y: 168 }], tone: 2 },
];

export const MUTED: Record<string, string> = {
  white: '#b9b7c2',
  grey: '#8a8b98',
  red: '#a4535d',
  orange: '#b47b5b',
  yellow: '#b0a05e',
  green: '#5f977d',
  blue: '#5a76a6',
  purple: '#7c6ba3',
  pink: '#b07399',
};

/** Detected photo colour → swatch shown in the colour picker. */
export const VIVID: Record<string, string> = {
  white: '#eeeef2',
  grey: '#a3a8b6',
  red: '#e0525f',
  orange: '#f08a5d',
  yellow: '#e8cf4a',
  green: '#4cc48a',
  blue: '#4f7fe0',
  purple: '#8c6ae0',
  pink: '#ec7fb5',
};

export function routeHold(route: RouteFile, id: string): Hold {
  const h = route.holds.find((x) => x.id === id);
  if (!h) throw new Error(`hold ${id} not in ${route.id}`);
  return h;
}

export function routeBounds(route: RouteFile, pad = 60) {
  const xs = route.holds.flatMap((h) => [h.center.x - h.w, h.center.x + h.w]);
  const ys = route.holds.flatMap((h) => [h.center.y - h.h, h.center.y + h.h]);
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad;
  const y0 = Math.max(-25, Math.min(-12, Math.min(...ys) - pad)), y1 = Math.max(...ys) + pad;
  return { x: x0, y: sy(y1), w: x1 - x0, h: y1 - y0 };
}

export function wallHoldsByRoute(): Map<string, WallHold[]> {
  const m = new Map<string, WallHold[]>();
  for (const h of WALL.holds) {
    const k = h.route ?? '';
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(h);
  }
  return m;
}

/** Closed Catmull-Rom spline through the outline (spec 12.1), SVG coords. */
export function smoothPath(pts: Vec[]): string {
  const p = pts.map(toSvg);
  const n = p.length;
  if (n < 3) return '';
  let d = `M${p[0].x.toFixed(2)},${p[0].y.toFixed(2)}`;
  for (let i = 0; i < n; i++) {
    const p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }
  return d + 'Z';
}
