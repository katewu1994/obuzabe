import { expect, it } from 'vitest';
import { edgeCost, goalWeights } from '@/lib/planner/cost';
import { candidates, localShortest, stableCosts } from '@/lib/planner/engine/candidates';
import { supportCosts } from '@/lib/planner/engine/support';
import type { Edge } from '@/lib/planner/moveFeatures';
import { EXTENSION_TARGET, stability } from '@/lib/planner/stability';
import { generateGraph, type StateGraph, type StateNode } from '@/lib/planner/stateGen';
import { toBeta } from '@/lib/planner/steps';
import { emptyMemory } from '@/lib/server/memoryModel';
import { ROUTES } from '@/lib/wall';

const ctx = { w: goalWeights(['fewerSteps']), personal: emptyMemory().personal, avoid: {}, practice: {} };
function move(from: string, to: string, patch: Partial<Edge> = {}): Edge {
  return { from, to, limb: 'RF', li: 3, reachRatio: 0.55, reachKey: 'RF:up', gripShape: 'jug',
    gripCost: 0.1, supportGrips: [{ shape: 'jug', cost: 0.1 }], releaseGap: 0,
    stanceWidth: 1, mobNeed: 1, highToe: -0.5, stepUp: 0.2,
    strain: 0.2, hipOut: 0, lockOff: 0, barnDoor: 0, hipShift: 0.3, footRaise: 0, eps: 0,
    signature: from + to, ...patch } as Edge;
}

function graph(...edges: Edge[]): StateGraph {
  const nodes = new Set(edges.flatMap(e => [e.from, e.to]));
  return { profileId: 'test', heightCm: 162, ape: 1, startUids: ['start'], topUids: ['top'],
    states: Object.fromEntries([...nodes].map(uid => [uid, { uid, mobNeed: 1 } as StateNode])),
    edges: Object.fromEntries([...nodes].map(uid => [uid, edges.filter(e => e.from === uid)])) };
}

it('chooses lower peak load even when the shortcut costs less and is a practice target', () => {
  const shortcut = move('start', 'top', { reachRatio: 0.93 });
  const via = [move('start', 'left', { gripCost: 0.65 }), move('left', 'right', { gripCost: 0.65 }),
    move('right', 'top', { gripCost: 0.65 })];
  const c = { ...ctx, practice: { [shortcut.signature]: 1 } };
  expect(edgeCost(shortcut, c)).toBeLessThan(via.reduce((sum, e) => sum + edgeCost(e, c), 0));
  expect(localShortest(graph(shortcut, ...via), c)(new Map())?.path).toEqual(via);
});

it('reconsiders the cheaper prefix when both alternatives lead to the same unavoidable crux', () => {
  const shorter = move('start', 'join', { strain: 0.35 });
  const crux = move('join', 'top', { barnDoor: 0.82 });
  const g = graph(shorter, move('start', 'mid'), move('mid', 'join'), crux);
  expect(localShortest(g, ctx)(new Map())?.path).toEqual([shorter, crux]);
  expect(stableCosts(graph({ ...shorter, mobNeed: 1.2 }, crux), ctx).size).toBe(0);
});

it('charges repeated demands within a shared band and counts a high first step from the mat', () => {
  const a = move('start', 'a', { strain: 0.65, fromHold: null });
  const b = move('start', 'b', { strain: 0.65, fromHold: null });
  const easy = move('b', 'top');
  const g = graph(a, move('a', 'top', { strain: 0.65 }), b, easy, move('start', 'top', { fromHold: null, stepUp: 0.9 }));
  expect(localShortest(g, ctx)(new Map())?.path).toEqual([b, easy]);
});

it('rates the supporting grip, settled hips and personal reach independently of the move count', () => {
  const easy = move('start', 'top');
  const rating = (patch: Partial<Edge>) => stability({ ...easy, ...patch }, ctx.personal);
  expect(rating({ supportGrips: [{ shape: 'sloper', cost: 0.85 }] }).factor).toBe('grip');
  expect(rating({ offBase: 1.5 }).factor).toBe('support');
  expect(rating({ lockOff: 0.6 }).factor).toBe('lock');
  expect(rating({ barnDoor: 0.8 }).band).toBeGreaterThan(rating({ barnDoor: 0.799 }).band);
  const near = { ...easy, reachRatio: 0.9 };
  expect(stability(near, { ...ctx.personal, reachMult: { 'RF:up': 0.95 } }).band)
    .toBeGreaterThan(rating(near).band);
});

it('minimizes repeat warnings even when the same finish sets the peak on every path', () => {
  const direct = move('start', 'join', { reachRatio: 0.93 });
  const finish = move('join', 'top', { reachRatio: 0.98 });
  const detour = [move('start', 'left'), move('left', 'join')];
  const parallel = [move('start', 'right'), move('right', 'join')];
  const back = move('join', 'right', { barnDoor: 0.81 });
  const g = graph(direct, ...detour, ...parallel, back, finish);
  const c = { ...ctx, practice: { [direct.signature]: 1 },
    avoid: { [detour[0].signature]: 1, [parallel[0].signature]: 1 } };
  expect(edgeCost(direct, c)).toBeLessThan(edgeCost(detour[0], c));
  const costs = stableCosts(g, c);
  expect(costs.has(direct)).toBe(false);
  expect(costs.has(back)).toBe(false);
  expect([...detour, ...parallel, finish].every(e => costs.has(e))).toBe(true);
  expect(localShortest(g, c)(new Map())?.path).toHaveLength(3);
});

it('retains zero-warning continuations to tied finishes, including alternative mat starts', () => {
  const a = move('start', 'top', { barnDoor: 0.85, hipShift: 1.8 });
  const b = move('other', 'mid', { barnDoor: 0.85 });
  const c = move('mid', 'end');
  const g = graph(a, b, c);
  g.startUids.push('other');
  g.topUids.push('end');
  expect(stableCosts(g, ctx).size).toBe(3);
  expect(localShortest(g, ctx)(new Map())?.path).toEqual([b, c]);
});

it('reopens the same peak band when the fewest warnings leave the arms too bent', async () => {
  const route = ROUTES.jade, g = generateGraph(route, 155);
  const c = { ...ctx, w: goalWeights([]), personal: { ...ctx.personal, mobility: 0.8 } };
  const limited = supportCosts(route, g, c, stableCosts(g, c));
  const { path, start } = localShortest(g, c)(new Map(), limited)!;
  const strict = toBeta(route, g, path, start, 0, c, 'strict').metrics;
  const [chosen] = await candidates(route, g, c);
  expect(strict.armExtension).toBeLessThan(EXTENSION_TARGET);
  expect(chosen.metrics.armExtension).toBeGreaterThanOrEqual(EXTENSION_TARGET);
  expect(chosen.metrics.warningCount).toBeGreaterThan(strict.warningCount);
  expect(chosen.metrics.peakBand).toBe(strict.peakBand);
  expect(chosen.metrics.mobNeed).toBeLessThanOrEqual(c.personal.mobility);
});

it('adapts the stationary grip before averaging two hands and leaves shared geometry unchanged', () => {
  const narrow = move('start', 'top', { li: 0, limb: 'LH',
    supportGrips: [{ shape: 'sloper', cost: 0.45 }] });
  const via = [move('start', 'mid', { gripCost: 0.6 }), move('mid', 'top')];
  const g = graph(narrow, ...via);
  const cautious = { ...ctx, personal: { ...ctx.personal, gripMult: { sloper: 2 } } };
  expect(localShortest(g, ctx)(new Map())?.path).toEqual([narrow]);
  expect(localShortest(g, cautious)(new Map())?.path).toEqual(via);
  const stepping = move('start', 'top', { supportGrips: [...narrow.supportGrips, { shape: 'jug', cost: 0.1 }] });
  expect(stability(stepping, cautious.personal).peak).toBeCloseTo((0.45 * 2 + 0.1) / 2 / 0.9);
  expect(localShortest(g, ctx)(new Map())?.path).toEqual([narrow]);
});

it('penalizes reaching from weak support more than an easy adjustment, especially after a fear report', () => {
  const penalty = (reachRatio: number, fear: number) => {
    const c = { ...ctx, personal: { ...ctx.personal, fear } };
    const edge = move('start', 'top', { li: 1, limb: 'RH', reachRatio });
    return edgeCost({ ...edge, releaseGap: 1.25 }, c) - edgeCost(edge, c);
  };
  expect(penalty(0.9, 1)).toBeGreaterThan(penalty(0.6, 1));
  expect(penalty(0.9, 2)).toBeGreaterThan(penalty(0.9, 1));
});
