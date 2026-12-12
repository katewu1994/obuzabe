import { expect, it, vi } from 'vitest';
import { projectBody } from '@/components/wall/projection';
import { frameAt, playbackSteps } from '@/hooks/usePlayback';
import { runAgent } from '@/lib/agent/run';
import { bodyDims, jointOf } from '@/lib/body/anthropometry';
import { solveLimb } from '@/lib/body/limb';
import { MOVE_MS, REACH_MS, SHIFT_MS } from '@/lib/body/motion';
import { agentSchema } from '@/lib/contracts';
import { goalWeights } from '@/lib/planner/cost';
import { Budget } from '@/lib/server/limits';
import { emptyMemory } from '@/lib/server/memoryModel';
import { motionInput } from '@/lib/server/motion';
import { planner } from '@/lib/server/plan';
import { profile, routeFor } from '@/lib/server/profiles';
import { LIMBS, type AgentEvent, type Beta } from '@/lib/types';
import { ROUTE_IDS, type RouteId } from '@/lib/wall';
import { isolatedDemo } from './local';

isolatedDemo();

// Only the paired test runner knows the short-lived bearer. Never read the
// production motion endpoint or dispatch a request to an arbitrary test URL.
const url = 'http://127.0.0.1:18045';
const enabled = process.env.MOTION_TEST_URL === url && !!process.env.MOTION_TEST_TOKEN;
type Seed = ReturnType<typeof motionInput>;
const pathKey = (input: Seed) => JSON.stringify([input.start, input.contacts,
  input.moves.map(({ limb, target, touch }) => [limb, target, touch])]);

async function read(id: RouteId, heightCm: number, budget: Budget) {
  const events: AgentEvent[] = [];
  const emit = (e: AgentEvent) => events.push(e);
  let betas: Beta[];
  if (heightCm === 162) {
    await runAgent(agentSchema.parse({ routeId: id, heightCm, goals: ['stable'] }), budget, emit);
    betas = events.find(e => e.type === 'candidates')?.betas ?? [];
  } else {
    const plan = planner('ts', budget, emit);
    betas = await plan(routeFor(id), await profile(id, heightCm, 1), {
      w: goalWeights(['stable']), personal: emptyMemory().personal, avoid: {}, practice: {},
    });
  }
  expect(events.filter(e => e.type === 'error' || e.type === 'fallback' && e.scope === 'motion')).toEqual([]);
  expect(betas.length).toBeGreaterThan(0);
  expect(budget.used).toBeGreaterThan(0);
  expect(budget.used).toBeLessThanOrEqual(heightCm === 162 ? 2 : 1);
  return betas;
}

function checkPlayback(id: RouteId, b: Beta, seeds: Map<string, Seed>) {
  const route = routeFor(id), d = bodyDims(b.heightCm, b.ape);
  const seed = seeds.get(pathKey(motionInput(route, b)));
  if (!seed) throw Error(`Contact sequence changed on ${id}/${b.heightCm}/${b.betaId}`);
  expect(b.motion?.improvement).toBeGreaterThanOrEqual(0);
  expect(b.entry.at(-1)!.after).toEqual(b.steps[0].after);
  let previous = b.entry[0].after;
  let contacts = 0, checked = 0;
  const ratios: number[] = [];
  for (const [i, step] of playbackSteps(b).entries()) {
    expect(step.before).toEqual(previous);
    previous = step.after;
    if (step.movingLimb) {
      const { loads, angles } = step.motion!;
      expect(loads[LIMBS.indexOf(step.movingLimb)]).toBe(0);
      expect(loads.reduce((a, v) => a + v, 0)).toBeCloseTo(1, 6);
      expect(angles.every(v => v >= 0 && v <= 180)).toBe(true);
    }
    for (let ms = step.movingLimb ? 0 : MOVE_MS; ms <= MOVE_MS; ms += 50) {
      const f = frameAt(route, b, step.index, ms / MOVE_MS);
      const { roots, ends, invalid } = projectBody({ d, ...f, mobility: b.metrics.mobNeed });
      if (invalid.length) throw Error([id, b.heightCm, b.betaId, step.index, ms, 'projection', ...invalid].join(' '));
      for (const limb of LIMBS) {
        if (f.contacts[limb]) contacts++;
        checked++;
        if (!solveLimb(d, limb, f.hip, f.hipZ, f.ends[limb], b.metrics.mobNeed)) {
          throw Error([id, b.heightCm, b.betaId, step.index, ms, limb].join(' '));
        }
      }
      // Same wall-only sample as acceptance #12, measured on the displayed
      // roots and endpoints. Even an alternate line must preserve its seed.
      if (step.index >= 0 && ms === MOVE_MS) {
        const [x, y] = i ? seed.moves[i - 1].end : seed.start;
        for (const hand of ['LH', 'RH'] as const) {
          const original = jointOf(hand, { x, y }, d);
          const extension = (root: typeof original) =>
            Math.hypot(root.x - ends[hand].x, root.y - ends[hand].y) / d.armMax;
          const ratio = extension(roots[hand]);
          if (ratio + 1e-7 < extension(original)) {
            throw Error([id, b.heightCm, b.betaId, step.index, hand, 'arm extension decreased'].join(' '));
          }
          ratios.push(ratio);
        }
      }
    }
  }
  ratios.sort((a, b) => a - b);
  const mid = ratios.length / 2;
  return { contacts, checked, median: (ratios[mid - 1] + ratios[mid]) / 2 };
}

function checkTransfer(b: Beta) {
  const route = routeFor('coral');
  const pair = b.steps.find((s, i, steps) => s.movingLimb === 'LF' && steps[i + 1]?.movingLimb === 'RF'
    && s.after.holds.LH === 'C08' && s.after.holds.RH === 'C08')!;
  expect(pair).toBeDefined();
  const touch = frameAt(route, b, pair.index, (SHIFT_MS + REACH_MS) / MOVE_MS);
  const rest = frameAt(route, b, pair.index, 1);
  const load = frameAt(route, b, pair.index + 1, SHIFT_MS / MOVE_MS);
  expect(load.ends).toEqual(touch.ends);
  const gap = (x: number) => Math.abs(touch.ends.LF.x - x);
  expect(gap(touch.hip.x)).toBeGreaterThan(gap(rest.hip.x));
  expect(gap(rest.hip.x)).toBeGreaterThan(gap(load.hip.x));
}

function checkKnees(b: Beta) {
  const d = bodyDims(b.heightCm), route = routeFor('ruby');
  const landing = b.steps.find(s => s.after.holds.LF === 'R08' && s.after.holds.RF === 'R07');
  expect(landing).toBeDefined();
  let gap = Infinity;
  let jump = 0;
  let last: ReturnType<typeof projectBody>['joints'] | undefined;
  for (const s of b.steps.slice(landing!.index - 1, landing!.index + 2)) {
    const frames = Math.round(MOVE_MS * 60 / 1000);
    for (let i = 0; i <= frames; i++) {
      const f = frameAt(route, b, s.index, i / frames);
      const { ends, joints, invalid } = projectBody({ d, ...f, mobility: b.metrics.mobNeed });
      expect(invalid).toEqual([]);
      if (s === landing) {
        if (last) for (const limb of ['LF', 'RF'] as const) {
          jump = Math.max(jump, Math.hypot(joints[limb].x - last[limb].x, joints[limb].y - last[limb].y));
        }
        last = joints;
      }
      if (ends.RF.x - ends.LF.x > 2 * d.hipW) gap = Math.min(gap, joints.RF.x - joints.LF.x);
    }
  }
  expect(Number.isFinite(gap)).toBe(true);
  expect(gap).toBeGreaterThan(d.hipW);
  expect(jump).toBeLessThan(10);
}

it.skipIf(!enabled)('checks arm extension and all four projected limbs every 50 ms on six routes over HTTP', async () => {
  vi.stubEnv('MOTION_SERVICE_URL', url);
  vi.stubEnv('MOTION_SERVICE_TOKEN', process.env.MOTION_TEST_TOKEN);
  let count = 0, improved = 0, contacts = 0, checked = 0, requests = 0;
  const medians: Record<string, number> = {};
  const seeds = new Map<string, Seed>();
  const send = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation((dest, init) => {
    if (String(dest) !== url + '/v1/solve' || requests >= 18) throw Error('Motion test request blocked');
    const input: { candidates: Seed[] } = JSON.parse(String(init?.body));
    for (const seed of input.candidates) seeds.set(pathKey(seed), seed);
    requests++;
    return send(dest, init);
  });
  for (const id of ROUTE_IDS) for (const height of [162, 180]) {
    seeds.clear();
    const budget = new Budget();
    const before = requests;
    const betas = await read(id, height, budget);
    expect(requests - before).toBe(budget.used);
    for (const b of betas) {
      const result = checkPlayback(id, b, seeds);
      contacts += result.contacts;
      checked += result.checked;
      if (b === betas[0]) {
        const key = id + '/' + height;
        medians[key] = result.median;
        expect(result.median, key).toBeGreaterThanOrEqual(.8);
      }
      count++;
      if (b.motion!.improvement > 1e-6) improved++;
    }
    if (height === 162 && id === 'ruby') checkKnees(betas[0]);
    if (height === 162 && id === 'coral') checkTransfer(betas[0]);
  }
  expect(improved).toBeGreaterThan(0);
  expect(requests).toBeLessThanOrEqual(18);
  console.log({ requests, candidates: count, improved, contacts, checked, medians });
}, 90000);
