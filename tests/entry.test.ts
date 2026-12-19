import { Record as NeoRecord } from 'neo4j-driver';
import { expect, it } from 'vitest';
import { adjacentFootsteps, firstStep, frameAt, playbackStep, playbackSteps } from '@/hooks/usePlayback';
import { MOVE_MS, REACH_MS, SHIFT_MS } from '@/lib/body/motion';
import { ensureGraph } from '@/lib/neo4j/planner';
import { edgeCost, goalWeights } from '@/lib/planner/cost';
import { candidates, localShortest } from '@/lib/planner/engine/candidates';
import { generateGraph } from '@/lib/planner/stateGen';
import { emptyMemory } from '@/lib/server/memoryModel';
import { profile, routeFor } from '@/lib/server/profiles';
import { LIMBS, RouteFileSchema } from '@/lib/types';

const coral = routeFor('coral');
const ctx = { w: goalWeights(['stable']), personal: emptyMemory().personal, avoid: {}, practice: {} };

it('plans the mat, intermediate foothold and weight transfers before the first numbered hand move', async () => {
  const { graph } = await profile('coral', 162, 1);
  const [b] = await candidates(coral, graph, ctx, 1);
  const floor = firstStep(b);
  expect(b.entry.map(s => [s.movingLimb, s.from, s.to])).toEqual([
    [null, null, null], ['RF', null, 'C01'], ['LF', null, 'C02'], ['RF', 'C01', 'C03'],
  ]);
  expect(b.entry[0].after.holds).toMatchObject({ LH: 'C05', RH: 'C06', LF: { y: 0 }, RF: { y: 0 } });
  expect(b.entry.at(-1)!.after).toEqual(b.steps[0].after);
  expect(b.steps[1]).toMatchObject({ index: 1, movingLimb: 'RH', to: 'C08', before: b.steps[0].after });
  expect(playbackStep(b, floor - 1)).toBe(b.entry[0]);
  expect(playbackSteps(b).map(s => s.index)).toEqual(Array.from({ length: b.steps.length - floor }, (_, i) => i + floor));
  expect(adjacentFootsteps(b, -1)).toBe(true);
  expect(adjacentFootsteps(b, 0)).toBe(false);
  const ground = frameAt(coral, b, floor, 1);
  const firstTouch = frameAt(coral, b, floor + 1, 1);
  expect(firstTouch.ends.RF.x).toBeGreaterThan(firstTouch.ends.LF.x);
  for (const s of b.entry.slice(1)) {
    const before = frameAt(coral, b, s.index - 1, 1);
    const after = frameAt(coral, b, s.index, 1);
    expect(frameAt(coral, b, s.index, 0)).toEqual(before);
    expect(after.ends[s.movingLimb!]).toEqual(coral.holds.find(h => h.id === s.to)!.footPoint);
    for (let ms = 0; ms <= MOVE_MS; ms += 50) {
      const frame = frameAt(coral, b, s.index, ms / MOVE_MS);
      const airborne = ms > SHIFT_MS && ms < SHIFT_MS + REACH_MS;
      expect(LIMBS.filter(l => !frame.contacts[l])).toEqual(airborne ? [s.movingLimb] : []);
      expect(frame.ends.LH).toEqual(ground.ends.LH);
      expect(frame.ends.RH).toEqual(ground.ends.RH);
      for (const foot of ['LF', 'RF'] as const) {
        expect(frame.ends[foot].y).toBeGreaterThanOrEqual(0);
        if (frame.contacts[foot]) expect(frame.ends[foot]).toEqual((ms <= SHIFT_MS ? before : after).ends[foot]);
      }
    }
  }
  expect(frameAt(coral, b, 0, 1)).toEqual(frameAt(coral, b, 1, 0));
});

it('charges both foot placements in search and scoring, allowing a direct mount when weighted differently', async () => {
  const { graph } = await profile('coral', 162, 1);
  const plan = await localShortest(graph, ctx)(new Map());
  const [b] = await candidates(coral, graph, ctx, 1);
  const path = plan!.path;
  expect(path.filter(e => e.fromHold === null)).toHaveLength(2);
  expect(b.totalCost).toBeCloseTo(path.reduce((total, e) => total + edgeCost(e, ctx), 0) + b.metrics.fatigue.cost, 8);
  const direct = { ...ctx, w: { ...ctx.w, highFoot: 0 } };
  const [alternative] = await candidates(coral, graph, direct, 1);
  expect(alternative.entry.slice(1).map(s => s.to)).toEqual(['C02', 'C03']);
  expect(alternative.steps[0].after).toEqual(b.steps[0].after);
  expect(frameAt(coral, alternative, firstStep(b), 1).ends.LF.y).toBe(0);
});

it('starts a single-grip route with matched hands and never releases a hand while a foot is grounded', async () => {
  const { graph } = await profile('slate', 162, 1);
  expect(graph.startUids.length).toBeGreaterThan(0);
  for (const id of graph.startUids) {
    const [lh, rh, lf, rf] = graph.states[id].h;
    expect(lh).toBe(rh);
    expect([lf, rf]).toMatchObject([{ y: 0 }, { y: 0 }]);
  }
  for (const state of Object.values(graph.states)) {
    const grounded = state.h.filter(v => typeof v !== 'number').length;
    for (const e of graph.edges[state.uid]) {
      const next = graph.states[e.to];
      expect(next.h.filter(v => typeof v !== 'number')).toHaveLength(Math.max(0, grounded - 1));
      if (grounded) expect(next.h.slice(0, 2)).toEqual(state.h.slice(0, 2));
    }
  }
});

it('returns no solution when START cannot be reached from the mat', async () => {
  const route = structuredClone(coral);
  for (const h of route.holds) if (h.isStart) {
    h.center.y += 180;
    h.handPoint.y += 180;
    h.footPoint.y += 180;
    h.outline = h.outline?.map(p => ({ ...p, y: p.y + 180 }));
  }
  const graph = generateGraph(RouteFileSchema.parse(route), 162);
  expect(graph.startUids).toEqual([]);
  expect(await candidates(route, graph, ctx)).toEqual([]);
});

it('exports only mat stances as free Neo4j starts and charges the real edges leaving them', async () => {
  const p = await profile('coral', 162, 1);
  const start = p.graph.profileId + '|Start';
  const states: { uid: string; groundLX: number | null; groundRX: number | null }[] = [];
  const moves: { from: string; to: string; props: { virtual?: boolean; fromHold?: string | null; entryLoad?: number } }[] = [];
  await ensureGraph(async (statement, params) => {
    if (statement.includes('RETURN p.version')) return [new NeoRecord(['version'], [null])];
    if (Array.isArray(params?.states)) states.push(...params.states);
    if (Array.isArray(params?.moves)) moves.push(...params.moves);
    return [];
  }, coral, p);
  const floor = states.filter(s => s.groundLX !== null && s.groundRX !== null).map(s => s.uid);
  expect(floor.length).toBeGreaterThan(0);
  expect(moves.filter(e => e.from === start && e.props.virtual).map(e => e.to)).toEqual(floor);
  const lifts = moves.filter(e => floor.includes(e.from));
  expect(lifts.every(e => !e.props.virtual && e.props.fromHold === null)).toBe(true);
  expect(lifts.some(e => e.props.entryLoad === 0)).toBe(true);
  expect(lifts.some(e => e.props.entryLoad! > 0)).toBe(true);
});
