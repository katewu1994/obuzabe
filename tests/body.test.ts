import { describe, expect, it } from 'vitest';
import { bodyDims, jointOf } from '@/lib/body/anthropometry';
import { kneesFit, solveLimb, straddlesHips } from '@/lib/body/limb';
import { minDistance, ROM, thetaMax } from '@/lib/body/rom';
import { makeMaps } from '@/lib/body/reachMap';
import { PoseSearch } from '@/lib/body/feasibility';
import { RouteFileSchema } from '@/lib/types';
import { ROUTES, ROUTE_IDS, WALL } from '@/lib/wall';

describe('body model', () => {
  const d = bodyDims(162);
  const hip = { x: 120, y: 130 };
  it('scales arm span separately and limits both extension and flexion', () => {
    expect(d.upperArm).toBeCloseTo(30.132);
    expect(d.leg).toBeCloseTo(85.86);
    expect(bodyDims(162, 1.05).leg).toBe(d.leg);
    expect(bodyDims(162, 1.05).arm).toBeCloseTo(d.arm * 1.05);
    const min = minDistance(d.thigh, d.shank, 145);
    expect(Math.sqrt(min ** 2 - d.dH ** 2)).toBeCloseTo(19.7, 0);
    const end = jointOf('RF', hip, d);
    expect(solveLimb(d, 'RF', hip, d.dH, end)).toBeNull();
    expect(solveLimb(d, 'RF', hip, d.dH, { ...end, y: end.y - d.leg })).toBeNull();
  });

  it('mirrors left and right and preserves both segment lengths in 3D', () => {
    const root = jointOf('RH', hip, d);
    const end = { x: root.x + 12, y: root.y + 48 };
    const right = solveLimb(d, 'RH', hip, d.dH, end, 1)!;
    const left = solveLimb(d, 'LH', hip, d.dH, { x: 2 * hip.x - end.x, y: end.y }, 1)!;
    expect(right.joint.x + left.joint.x).toBeCloseTo(2 * hip.x);
    const { x, y, z } = right.joint;
    expect(z).toBeGreaterThanOrEqual(0.025 * d.H);
    expect(Math.hypot(x - root.x, y - root.y, z - d.dS)).toBeCloseTo(d.upperArm);
    expect(Math.hypot(x - end.x, y - end.y, z)).toBeCloseTo(d.foreArm);
  });

  it('interpolates joint limits monotonically including the side and extension boundaries', () => {
    for (const rows of Object.values(ROM)) {
      for (const l of rows) {
        expect(thetaMax(-l.inward, l)).toBe(l.flex);
        expect(thetaMax(l.frog, l)).toBe(l.flex);
        expect(thetaMax(90, l)).toBe(l.abd);
        expect(thetaMax(-90, l)).toBe(l.add);
        expect(thetaMax(-120, l)).toBe(l.ext);
      }
      for (let a = -180; a <= 180; a++) {
        expect(thetaMax(a, rows[0])).toBeLessThanOrEqual(thetaMax(a, rows[1]));
        expect(thetaMax(a, rows[1])).toBeLessThanOrEqual(thetaMax(a, rows[2]));
      }
    }
  });

  it('rejects crossed feet and feet higher than both hands', () => {
    const s = new PoseSearch(d, makeMaps(1));
    const hands = [{ x: 15, y: 180 }, { x: 50, y: 182 }];
    expect(s.grid([...hands, { x: 50, y: 70 }, { x: 15, y: 70 }])).toHaveLength(0);
    expect(s.grid([...hands, { x: 15, y: 250 }, { x: 50, y: 250 }])).toHaveLength(0);
  });

  it('rejects the old Ruby stance even though both legs individually reach the holds', () => {
    const pelvis = { x: 584, y: 234 };
    const lf = ROUTES.ruby.holds.find(h => h.id === 'R08')!.footPoint;
    const rf = ROUTES.ruby.holds.find(h => h.id === 'R07')!.footPoint;
    const left = solveLimb(d, 'LF', pelvis, 0.24 * d.H, lf, 1)!;
    const right = solveLimb(d, 'RF', pelvis, 0.24 * d.H, rf, 1)!;
    expect(straddlesHips(d, pelvis.x, lf, rf)).toBe(true);
    expect(kneesFit(d, rf.x - lf.x, pelvis.x - left.joint.x, right.joint.x - pelvis.x)).toBe(false);
    // A single turned leg with clearance is allowed in either direction.
    expect(kneesFit(d, 2 * d.hipW, 0, d.hipW)).toBe(true);
    expect(kneesFit(d, 2 * d.hipW, d.hipW, 0)).toBe(true);
    expect(straddlesHips(d, pelvis.x, lf, lf)).toBe(false);
  });

  it('keeps the pelvis below the grips even when both pairs share holds on Coral', () => {
    const search = new PoseSearch(d, makeMaps(1));
    const hand = ROUTES.coral.holds.find(h => h.id === 'C08')!.handPoint;
    const foot = ROUTES.coral.holds.find(h => h.id === 'C07')!.footPoint;
    const poses = search.grid([hand, hand, foot, foot]);
    expect(poses.length).toBeGreaterThan(0);
    for (const p of poses) {
      expect(hand.y - p.hip.y).toBeGreaterThanOrEqual(0.1 * d.H);
      expect(p.hip.y - foot.y).toBeGreaterThanOrEqual(0.12 * d.H);
    }
  });
});

it('links every registered route to the corresponding holds on the sample wall', () => {
  expect(ROUTE_IDS).toEqual(expect.arrayContaining(['coral', 'slate', 'blush', 'jade', 'gold', 'ruby']));
  for (const id of ROUTE_IDS) {
    const route = ROUTES[id];
    expect(route.id).toBe(id);
    const members = WALL.holds.filter(h => h.route === id);
    expect(members).toHaveLength(route.holds.length);
    for (const h of route.holds) {
      expect(members.find(w => w.id === h.sourceId)).toMatchObject({
        routeHoldId: h.id, center: h.center, outline: h.outline,
      });
    }
  }
});

it('validates annotation geometry and the start and goal sets', () => {
  for (const r of Object.values(ROUTES)) expect(RouteFileSchema.safeParse(r).success).toBe(true);
  for (const bad of [{ id: 'C02' }, { handPoint: { x: 400, y: 120 } }, { isStart: true }, { isTop: true },
    { center: { x: -1, y: 20 } }]) {
    const r = structuredClone(ROUTES.coral);
    Object.assign(r.holds[0], bad);
    expect(RouteFileSchema.safeParse(r).success).toBe(false);
  }
});
