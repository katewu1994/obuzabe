import { expect, it } from 'vitest';
import { RouteFileSchema, WallPreviewSchema, WallTruthSchema, type Vec } from '@/lib/types';
import { calibrateRoute, calibrateWall, validDirection, validNewScale } from '@/lib/vision/calibration';
import { ROUTES, WALL } from '@/lib/wall';

it('reserves the low-resolution scale for the original photo and wall dimensions', () => {
  expect(validNewScale(1.213)).toBe(false);
  expect(WallTruthSchema.safeParse(WALL).success).toBe(true);
  for (const route of Object.values(ROUTES)) {
    expect(RouteFileSchema.safeParse(route).success).toBe(true);
    const otherPhoto = { ...route.annotation, photo: 'new-wall.jpg' };
    expect(RouteFileSchema.safeParse({ ...route, annotation: otherPhoto }).success).toBe(false);
    expect(RouteFileSchema.safeParse({ ...route, wall: { ...route.wall, widthCm: 750 } }).success).toBe(false);
    for (const pxPerCm of [0.5, 1.212, 1.214, 1.999, 30.01]) {
      const annotation = { ...route.annotation, pxPerCm };
      expect(RouteFileSchema.safeParse({ ...route, annotation }).success).toBe(false);
    }
  }
  for (const patch of [{ photo: 'other.jpg' }, { sha256: '0'.repeat(64) }, { pxPerCm: 1.2 },
    { wall: { ...WALL.wall, heightCm: 444 } }]) {
    expect(WallTruthSchema.safeParse({ ...WALL, ...patch }).success).toBe(false);
  }
});

it('keeps an uncalibrated upload out of checked wall data', () => {
  const preview = { ...WALL, calibrated: false, photo: 'preview', pxPerCm: 1, holds: [] };
  expect(WallPreviewSchema.safeParse(preview).success).toBe(true);
  expect(WallPreviewSchema.safeParse({ ...preview, holds: WALL.holds }).success).toBe(false);
  expect(WallTruthSchema.safeParse(preview).success).toBe(false);
  expect(WallTruthSchema.safeParse({ ...preview, pxPerCm: 2 }).success).toBe(false);
});

it.each([2, 2.426, 30])('preserves image positions for route and wall exports at %f px/cm', pxPerCm => {
  const route = ROUTES.coral;
  const before = structuredClone(route);
  const out = calibrateRoute(route, pxPerCm);
  const wall = calibrateWall(WALL, pxPerCm);
  expect(RouteFileSchema.safeParse(out).success).toBe(true);
  expect(WallTruthSchema.safeParse(wall).success).toBe(true);
  expect(out.wall.widthCm * pxPerCm).toBeCloseTo(route.wall.widthCm * route.annotation.pxPerCm, 8);
  expect(out.wall.heightCm * pxPerCm).toBeCloseTo(route.wall.heightCm * route.annotation.pxPerCm, 8);
  expect(wall.wall).toMatchObject({ widthCm: out.wall.widthCm, heightCm: out.wall.heightCm });
  expect(wall.originPx).toEqual(WALL.originPx);
  expect(wall.sha256).toEqual(WALL.sha256);
  const check = (a: Vec, b: Vec) => {
    expect(b.x * pxPerCm).toBeCloseTo(a.x * WALL.pxPerCm, 8);
    expect(b.y * pxPerCm).toBeCloseTo(a.y * WALL.pxPerCm, 8);
  };
  route.holds.forEach((hold, i) => {
    const next = out.holds[i];
    expect(next.w * pxPerCm).toBeCloseTo(hold.w * WALL.pxPerCm, 8);
    expect(next.h * pxPerCm).toBeCloseTo(hold.h * WALL.pxPerCm, 8);
    expect(next.loadDir).toBe(hold.loadDir);
    check(hold.center, next.center);
    check(hold.handPoint, next.handPoint);
    check(hold.footPoint, next.footPoint);
    hold.outline?.forEach((point, j) => check(point, next.outline![j]));
    const full = wall.holds.find(w => w.id === hold.sourceId);
    expect(full?.center).toEqual(next.center);
    expect(full?.outline).toEqual(next.outline);
  });
  expect(route).toEqual(before);
});

it('keeps unmarked pulls distinct from confirmed directions and requires a suitable special grip direction', () => {
  expect(validDirection('pull', null)).toBe(true);
  expect(validDirection('pull', 360)).toBe(false);
  expect(validDirection('sidepull', 345)).toBe(true);
  expect(validDirection('undercling', 105)).toBe(true);
  for (const route of [ROUTES.coral, ROUTES.slate]) {
    const copy = structuredClone(route);
    const special = copy.holds.find(h => h.grip !== 'pull')!;
    expect(special.loadDir).not.toBeNull();
    for (const invalid of [270, null]) {
      special.loadDir = invalid;
      const result = RouteFileSchema.safeParse(copy);
      expect(result.error?.issues[0].path.at(-1)).toBe('loadDir');
    }
    expect(calibrateRoute(route, 2).holds.filter(h => h.usage !== 'foot' && h.loadDir === null).length)
      .toBeGreaterThan(0);
  }
});
