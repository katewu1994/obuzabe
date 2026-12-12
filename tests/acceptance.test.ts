import { expect, it, vi } from 'vitest';
import { POST as admin } from '@/app/api/admin/route';
import { POST as agent } from '@/app/api/agent/route';
import { POST as compare } from '@/app/api/compare/route';
import { POST as stuck } from '@/app/api/stuck/route';
import { POST as preference } from '@/app/api/preference/route';
import { projectBody } from '@/components/wall/projection';
import { frameAt, playbackSteps } from '@/hooks/usePlayback';
import { readEvents, type CompareResult } from '@/lib/api';
import { bodyDims, jointOf } from '@/lib/body/anthropometry';
import { distance } from '@/lib/body/feasibility';
import { solveLimb } from '@/lib/body/limb';
import { MOVE_MS, REACH_MS, SHIFT_MS } from '@/lib/body/motion';
import { goalWeights } from '@/lib/planner/cost';
import { candidates } from '@/lib/planner/engine/candidates';
import { similar } from '@/lib/planner/signature';
import { emptyMemory } from '@/lib/server/memoryModel';
import { profile, routeFor } from '@/lib/server/profiles';
import { DEFAULT_WEIGHTS, LIMBS, type AgentEvent, type Beta } from '@/lib/types';
import { ROUTE_IDS, type RouteId } from '@/lib/wall';
import { isolatedDemo, post } from './local';

isolatedDemo();
const gate = process.env.OBUZABE_ACCEPTANCE === '1';

function checkSteps(beta: Beta) {
  for (const s of beta.steps) {
    for (const p of [s.before, s.after]) {
      expect(Object.keys(p.holds)).toHaveLength(4);
      expect([p.hip.x, p.hip.y, p.hipZ].every(Number.isFinite)).toBe(true);
    }
    if (s.index) {
      expect(s.before).toEqual(beta.steps[s.index - 1].after);
      expect(s.transitionHipZ).toBeGreaterThan(0);
      expect(s.transitionHip).toBeTruthy();
      expect(LIMBS.filter(l => s.before.holds[l] !== s.after.holds[l])).toEqual([s.movingLimb]);
    }
    expect(s.reachRatio).toBeLessThanOrEqual(1);
  }
}

async function run(routeId: RouteId, choice?: { signature: string; mode: 'avoid' | 'practice' }) {
  const t = performance.now();
  const res = await agent(post({ routeId, heightCm: 162, goals: ['stable'], choice }));
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const events: AgentEvent[] = [];
  for await (const e of readEvents(res.body!)) {
    events.push(e);
    if (e.type === 'beta') expect(performance.now() - t).toBeLessThan(5000);
  }
  expect(events.at(-1)).toMatchObject({ type: 'done', requests: 0 });
  const beta = events.find(e => e.type === 'beta')!.beta;
  const results = events.find(e => e.type === 'candidates')!.betas;
  expect(new Set(results.map(b => b.handSequence.join())).size).toBe(results.length);
  expect(beta).toEqual(results[0]);
  for (const b of results) {
    checkSteps(b);
    for (const s of b.steps.filter(s => s.isKey)) {
      const note = events.filter(e => e.type === 'explanation').find(e => e.stepIndex === s.index && e.refs[0] === b.betaId);
      expect(note?.ja.trim()).toBeTruthy();
      expect(note?.en.trim()).toBeTruthy();
    }
  }
  return { beta, events };
}

it('compares heights without reusing personal preferences', async () => {
  const out: CompareResult = await (await compare(post({ routeId: 'coral', h1: 162, h2: 180 }))).json();
  expect(out.a!.handSequence).not.toEqual(out.b!.handSequence);
  expect(out.split).toBeGreaterThan(0);
  expect(out.shared).toEqual({ a: 6, b: 7 });
  expect(out.blocked).toEqual({ height: 162, hold: 'C11' });
  const swapped = await compare(post({ routeId: 'coral', h1: 180, h2: 162 }));
  expect(await swapped.json()).toMatchObject({ shared: { a: 7, b: 6 }, blocked: out.blocked });
  console.log('Coral 162 / 180 first split', out.split);
  checkSteps(out.a!);
  checkSteps(out.b!);
  const same = await compare(post({ routeId: 'coral', h1: 162, h2: 162 }));
  expect((await same.json()).split).toBeNull();
});

it('loads each new foothold before releasing the other foot with both hands still on C08', async () => {
  const route = routeFor('coral');
  const { beta } = await run('coral');
  const steps = beta.steps.slice(3, 6);
  expect(steps.map(s => s.movingLimb)).toEqual(['LF', 'RF', 'LF']);
  for (const s of steps) {
    expect(s.after.holds).toMatchObject({ LH: 'C08', RH: 'C08' });
    expect(s.after.holds.LF).not.toBe(s.after.holds.RF);
    const frame = (ms: number) => frameAt(route, beta, s.index, ms / MOVE_MS);
    for (let ms = 0; ms <= MOVE_MS; ms += 50) {
      const f = frame(ms);
      const airborne = ms > SHIFT_MS && ms < SHIFT_MS + REACH_MS;
      expect(LIMBS.filter(l => !f.contacts[l])).toEqual(airborne ? [s.movingLimb] : []);
      expect(f.hip.y).toBeLessThan(f.ends.LH.y - 0.1 * beta.heightCm);
    }
    if (s === steps.at(-1)) continue;
    const foot = s.movingLimb!;
    const touch = frame(SHIFT_MS + REACH_MS);
    const rest = frame(MOVE_MS);
    const load = frameAt(route, beta, s.index + 1, SHIFT_MS / MOVE_MS);
    expect(rest.ends).toEqual(touch.ends);
    expect(load.ends).toEqual(touch.ends);
    const gap = (x: number) => Math.abs(touch.ends[foot].x - x);
    expect(gap(rest.hip.x)).toBeLessThan(gap(touch.hip.x));
    expect(gap(load.hip.x)).toBeLessThan(gap(rest.hip.x));
    expect(gap(touch.hip.x) - gap(load.hip.x)).toBeGreaterThan(0.045 * beta.heightCm);
  }
});

it('uses intermediate holds to avoid the near-limit opening reach on Coral at 180 cm', async () => {
  const route = routeFor('coral');
  const { graph } = await profile('coral', 180, 1);
  const [beta] = await candidates(route, graph, { w: goalWeights(['stable']), avoid: {}, practice: {},
    personal: emptyMemory().personal });
  expect(beta.entry.at(-1)?.after.holds.LF).toBe('C02');
  expect(beta.steps.slice(3, 6).map(s => [s.movingLimb, s.to])).toEqual([
    ['RH', 'C07'], ['RF', 'C06'], ['RH', 'C08'],
  ]);
  expect(beta.metrics.maxReach).toBeLessThanOrEqual(0.92);
  expect(beta.metrics.maxStrain).toBeLessThan(0.8);
  expect(beta.metrics.lockOffSteps).toEqual([]);
  expect(beta.metrics.barnDoorSteps).toEqual([]);
});

it('allows wide side steps with open knees on Jade at limited mobility', async () => {
  const { graph } = await profile('jade', 155, 1);
  const [beta] = await candidates(routeFor('jade'), graph, { w: DEFAULT_WEIGHTS, avoid: {}, practice: {},
    personal: { ...emptyMemory().personal, mobility: 0.8 } });
  expect(beta.metrics.mobNeed).toBe(0.8);
});

it('opens the knees through the wide Ruby step, including the weight transfer', async () => {
  const route = routeFor('ruby');
  const { beta } = await run('ruby');
  const d = bodyDims(beta.heightCm);
  const landing = beta.steps.find(s => s.after.holds.LF === 'R08' && s.after.holds.RF === 'R07')!;
  expect(landing.movingLimb).toBe('LF');
  expect(landing.after.holds).toMatchObject({ LH: 'R11', RH: 'R09' });
  let minGap = Infinity;
  for (const s of beta.steps.slice(landing.index - 1, landing.index + 2)) {
    const frames = Math.round(MOVE_MS * 60 / 1000);
    for (let i = 0; i <= frames; i++) {
      const f = frameAt(route, beta, s.index, i / frames);
      const { ends, joints, roots } = projectBody({ d, ...f, mobility: beta.metrics.mobNeed });
      for (const leg of ['LF', 'RF'] as const) {
        expect(ends[leg]).toEqual(f.ends[leg]);
        expect(distance(roots[leg], joints[leg])).toBeLessThanOrEqual(d.thigh + 1e-6);
        expect(distance(joints[leg], ends[leg])).toBeLessThanOrEqual(d.shank + 1e-6);
      }
      if (ends.RF.x - ends.LF.x > 2 * d.hipW) minGap = Math.min(minGap, joints.RF.x - joints.LF.x);
    }
  }
  expect(Number.isFinite(minGap)).toBe(true);
  expect(minGap).toBeGreaterThan(d.hipW);
});

it.each([0, 2])('replans after a hint and carries three real attempts from Coral to Slate (%i preset)', async presetCount => {
  for (const id of ROUTE_IDS) await profile(id, 162, 1);
  if (presetCount) {
    const demo = await (await admin(post({ action: 'preset' }))).json();
    expect(demo.attempts).toMatchObject([{ reason: 'fear' }, { reason: 'fear' }]);
  }
  const { beta, events } = await run('coral');
  const first = events.find(e => e.type === 'candidates')!.items[0];
  if (presetCount) expect(first.repeat).toEqual({ index: 1, hold: 'C08' });
  else expect(first.repeat).toBeUndefined();
  const plans = events.filter(e => e.type === 'tool_result').filter(e => e.name === 'plan_betas');
  expect(plans).toHaveLength(2);
  // The reach guard now applies from the first search. The lock-off on
  // the fourth move still merits a review, even with both hands on C08.
  expect(plans[0].hints?.join()).not.toContain('maxReach');
  expect(plans[0].hints?.join()).toContain('step 4 joint strain');
  expect(beta.metrics.crux).toEqual({ index: 4, factor: 'lock' });
  expect(beta.steps[4].isKey).toBe(true);
  expect(beta.metrics.maxReach).toBeLessThanOrEqual(0.92);
  const step = beta.steps[1], signature = step.signature!;
  expect(step).toMatchObject({ movingLimb: 'RH', to: 'C08', signature: 'RH|up|0.85+|jug' });
  for (let times = presetCount + 1; times <= 3; times++) {
    const res = await stuck(post({ routeId: 'coral', heightCm: 162, step: step.index,
      holdId: step.to, signature, reason: 'reach' }));
    expect((await res.json()).times).toBe(times);
  }
  const hits = (b: Beta) => b.steps.filter(s => s.signature && similar(signature)[s.signature]).length;
  const baseline = (await run('slate')).beta;
  expect(hits(baseline)).toBeGreaterThan(0);
  for (const mode of ['avoid', 'practice'] as const) {
    const choice = { signature, mode };
    expect((await preference(post(choice))).status).toBe(200);
    const { beta: next, events } = await run('slate', choice);
    if (mode === 'avoid') {
      expect(hits(next)).toBe(0);
      expect(events.some(e => e.type === 'explanation' && e.en.includes('sequence changes'))).toBe(true);
      expect(next.metrics.steps).toBeLessThanOrEqual(baseline.metrics.steps + 2);
    } else {
      expect(next.metrics.practiceHits.length).toBeGreaterThan(0);
      expect(hits(next)).toBe(next.metrics.practiceHits.length);
    }
  }
  const risk = baseline.steps.filter(s => (s.coordination?.barnDoor ?? 0) >= 0.8).map(s => s.index);
  console.log('Coral max reach', beta.metrics.maxReach.toFixed(3), 'Slate high swing moves after three records', risk);
  if (gate) expect.soft(risk, 'Slate swing threshold').toEqual([]);
});

it('returns a typed unreachable event and identifies offline fallbacks', async () => {
  vi.stubEnv('PLANNER_ENGINE', 'neo4j');
  vi.stubEnv('AGENT_MODE', 'llm');
  const res = await agent(post({ routeId: 'slate', heightCm: 155 }));
  const events: AgentEvent[] = [];
  for await (const e of readEvents(res.body!)) events.push(e);
  expect(events.filter(e => e.type === 'fallback').map(e => e.scope).sort()).toEqual(['agent', 'engine', 'memory']);
  expect(events.at(-1)).toMatchObject({ type: 'error', message: 'unreachable', requests: 0 });
});

it('validates all four projected limbs at 50 ms intervals on all registered routes and demo profiles', async () => {
  let checked = 0, reachable = 0;
  const missed: string[] = [], low: string[] = [], swing: string[] = [];
  for (const id of ROUTE_IDS) for (const h of [155, 162, 170, 180]) {
    const route = routeFor(id), { graph } = await profile(id, h, 1), d = bodyDims(h);
    for (const mobility of [0.8, 1, 1.2]) {
      const [b] = await candidates(route, graph, { w: DEFAULT_WEIGHTS, avoid: {}, practice: {},
        personal: { ...emptyMemory().personal, mobility } });
      const name = [id, h, mobility].join('/');
      if (!b) {
        missed.push(name);
        expect(mobility === 1 && [162, 180].includes(h)).toBe(false);
        continue;
      }
      reachable++;
      expect(b.metrics.mobNeed).toBeLessThanOrEqual(mobility);
      const ratios: number[] = [];
      for (const s of playbackSteps(b)) {
        const end = frameAt(route, b, s.index, 1);
        // Keep the wall-only extension benchmark separate from the mat.
        if (s.index >= 0) for (const l of ['LH', 'RH'] as const)
          ratios.push(distance(jointOf(l, end.hip, d), end.ends[l]) / d.armMax);
        if (mobility === 1 && [162, 180].includes(h) && (s.coordination?.barnDoor ?? 0) >= 0.8) swing.push(name + '#' + s.index);
        for (let ms = 0; ms <= MOVE_MS; ms += 50) {
          const f = frameAt(route, b, s.index, ms / MOVE_MS);
          const { invalid } = projectBody({ d, ...f, mobility: b.metrics.mobNeed });
          if (invalid.length) throw new Error([name, s.index, ms, 'projection', ...invalid].join(' '));
          for (const l of LIMBS) {
            checked++;
            if (!solveLimb(d, l, f.hip, f.hipZ, f.ends[l], mobility))
              throw new Error([name, s.index, ms, l].join(' '));
          }
        }
      }
      ratios.sort((a, b) => a - b);
      const mid = ratios.length / 2, median = (ratios[mid] + ratios[mid - 1]) / 2;
      expect(b.metrics.armExtension).toBeCloseTo(median, 8);
      if (median < 0.8) low.push(name + '=' + median.toFixed(3));
    }
  }
  console.log({ checked, reachable, missed, swing, low });
  if (gate) {
    expect.soft(low, 'Median supporting arm extension').toEqual([]);
    expect.soft(swing, 'Swing threshold for the demo heights').toEqual([]);
  }
}, 90000);
