import type { Grip, RouteFile, Vec, WallTruth } from '../types';

type Size = { widthCm: number; heightCm: number };
type Scale = { photo: string; pxPerCm: number; sha256?: string };

// Route files identify the sample by path. Whole-wall files additionally
// carry the digest of the public photo and must match it exactly.
const sampleDigest = '5102fa01f23ec70de4e1fddc624a8f22aacc83f577eceee7c893a38c19e34e68';

export const validNewScale = (pxPerCm: number) => pxPerCm >= 2 && pxPerCm <= 30;

/** Keep the measured low-resolution fixture usable without allowing
 * its calibration on a new photo or a differently dimensioned wall. */
export function validScale({ photo, pxPerCm, sha256 }: Scale, wall: Size) {
  return validNewScale(pxPerCm) || (photo === 'data/wall/wall.jpg' && pxPerCm === 1.213 &&
    wall.widthCm === 748 && wall.heightCm === 453 && (sha256 === undefined || sha256 === sampleDigest));
}

/** Permit fine adjustment while preserving the dominant loading axis. */
export function validDirection(grip: Grip, degrees: number | null) {
  if (degrees === null) return grip === 'pull';
  if (!(degrees >= 0 && degrees < 360)) return false;
  if (grip === 'undercling') return Math.abs(degrees - 90) <= 45;
  if (grip === 'sidepull') return degrees <= 45 || degrees >= 315 || Math.abs(degrees - 180) <= 45;
  return true;
}

/** Keep the original image coordinate system throughout editing. Convert
 * only at export, always from the source scale to avoid cumulative drift. */
function conversion(from: number, to: number) {
  if (from !== to && !validNewScale(to)) throw new RangeError('Invalid calibration');
  const ratio = from / to;
  const point = ({ x, y }: Vec) => ({ x: x * ratio, y: y * ratio });
  const size = <T extends Size>(wall: T) => ({
    ...wall, widthCm: wall.widthCm * ratio, heightCm: wall.heightCm * ratio,
  });
  const hold = <T extends { center: Vec; w: number; h: number; outline?: Vec[] }>(h: T) => ({
    ...h, center: point(h.center), w: h.w * ratio, h: h.h * ratio,
    ...(h.outline && { outline: h.outline.map(point) }),
  });
  return { point, size, hold };
}

export function calibrateRoute(route: RouteFile, pxPerCm: number): RouteFile {
  const c = conversion(route.annotation.pxPerCm, pxPerCm);
  return {
    ...route, wall: c.size(route.wall), annotation: { ...route.annotation, pxPerCm },
    holds: route.holds.map(h => ({
      ...c.hold(h), handPoint: c.point(h.handPoint), footPoint: c.point(h.footPoint),
    })),
  };
}

export function calibrateWall(source: WallTruth, pxPerCm: number): WallTruth {
  const c = conversion(source.pxPerCm, pxPerCm);
  return { ...source, wall: c.size(source.wall), pxPerCm, holds: source.holds.map(c.hold) };
}
