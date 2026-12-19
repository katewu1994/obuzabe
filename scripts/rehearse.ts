/** Section 14 rehearsal. Build four fresh in-memory graphs without loading
 * credentials, the user's saved history, motion services or disk caches. */
import { reflection, reviewedCandidates } from '../lib/agent/policy';
import { agentSchema } from '../lib/contracts';
import { sharedSplit } from '../lib/planner/compare';
import { directMove } from '../lib/planner/directMove';
import { goalWeights, type CostCtx } from '../lib/planner/cost';
import { candidates } from '../lib/planner/engine/candidates';
import { matchMemory, similar } from '../lib/planner/signature';
import { REACH_LIMIT } from '../lib/planner/stability';
import { generateGraph, stateUid } from '../lib/planner/stateGen';
import { firstDivergence } from '../lib/planner/steps';
import { preset } from '../lib/server/memory';
import { apply, emptyMemory, entries, learnedPersonal, type Memory } from '../lib/server/memoryModel';
import { routeFor } from '../lib/server/profiles';
import { LIMBS, type Beta, type Pose } from '../lib/types';

const fixture = (id: 'coral' | 'slate', height: 162 | 180) => {
  const route = routeFor(id);
  return { route, graph: generateGraph(route, height) };
};
type Fixture = ReturnType<typeof fixture>;
let failures = 0;
function check(name: string, ok: boolean, detail: string) {
  if (!ok) failures++;
  console.log(ok ? 'PASS' : 'FAIL', name, detail);
}

// As in the local reader, inspect the first choice, then replan at most once.
async function read({ route, graph }: Fixture, state: Memory, mode?: 'avoid' | 'practice') {
  const choice = mode ? { mode, signature: entries(state)[0].signature } : null;
  const req = agentSchema.parse({ routeId: route.id, heightCm: graph.heightCm, goals: ['stable'], choice });
  const table = choice ? similar(choice.signature) : {};
  const ctx: CostCtx = { w: goalWeights(req.goals), stable: req.goals.includes('stable'), personal: learnedPersonal(state),
    avoid: mode === 'avoid' ? table : {}, practice: mode === 'practice' ? table : {} };
  const initial = await candidates(route, graph, ctx);
  const first = initial[0];
  if (!first) throw new Error(route.id + '/' + graph.heightCm + ' unreachable');
  const { hints, adjusted } = reflection(first, req, ctx.w, initial);
  if (!hints.length) return { first, best: first, hints };
  const revised = await candidates(route, graph, { ...ctx, w: adjusted }, 3, undefined, 2);
  return { first, best: reviewedCandidates(first, revised, initial)[0] ?? first, hints };
}

function complete({ graph }: Fixture, b: Beta) {
  const uid = (pose: Pose) => stateUid(graph.profileId, LIMBS.map(l => pose.holds[l]));
  return graph.startUids.includes(uid(b.entry[0].before))
    && graph.topUids.includes(uid(b.steps.at(-1)!.after)) && b.metrics.mobNeed <= 1;
}

async function main() {
  console.log('Local TS · synthetic histories · 0 external requests');
  const coral = fixture('coral', 162), tall = fixture('coral', 180);
  const slate = fixture('slate', 162), tallSlate = fixture('slate', 180);
  const neutral = async ({ route, graph }: Fixture) => (await candidates(route, graph,
    { w: goalWeights([]), personal: emptyMemory().personal, avoid: {}, practice: {} }, 1))[0];
  const a = await neutral(coral), b = await neutral(tall);
  const split = firstDivergence(a, b);
  const middle = sharedSplit(coral.route, a, b, split);
  const left = middle && a.steps[middle.a], right = middle && b.steps[middle.b];
  const shared = !!left && !!right && LIMBS.every(l => typeof left.before.holds[l] === 'string'
    && left.before.holds[l] === right.before.holds[l]);
  const extraMove = right && directMove(coral.graph, right, 1) === false
    && directMove(tall.graph, right, 1) === true && right.reachRatio >= 0.85;
  check('A (shared stance and direct reach)', a.handSequence.join() !== b.handSequence.join() && split !== null && shared && !!extraMove,
    'first split ' + split + (left && right
      ? ` · shared stance ${LIMBS.map(l => left.before.holds[l]).join('/')} · 162 #${left.index} ${left.movingLimb}→${left.to} (${left.reachRatio.toFixed(3)}) · 180 #${right.index} ${right.movingLimb}→${right.to} (${right.reachRatio.toFixed(3)})`
      : ' · no shared middle stance'));
  if (extraMove) console.log('The 162 cm graph has no direct edge for the 180 cm move from these contacts.');

  const firstRecord = preset().find(c => c.action === 'stuck');
  if (!firstRecord) throw new Error('No stuck move in the demo preset');
  const example = firstRecord.input;
  const table = similar(example.signature);
  const hits = (beta: Beta) => beta.steps.filter(s => s.index > 0 && s.signature && table[s.signature] >= 0.5).length;
  const noHistory = await read(slate, emptyMemory());
  check('C', hits(noHistory.best) >= 1, 'Slate before training · ' + hits(noHistory.best) + ' similar moves');

  for (const usePreset of [false, true]) {
    const state = emptyMemory();
    if (usePreset) for (const change of preset()) apply(state, change);
    const source = await read(coral, state);
    const step = source.best.steps[example.step];
    const present = step?.signature === example.signature && step.to === example.holdId;
    console.log('\n' + (usePreset ? '2 × fear + 1 × reach' : '3 × reach') +
      ' · all three records replay the same Coral move, with no new plan between records');
    check('B', present, `Coral #${example.step} ${step?.to} · ${step?.signature}`);
    if (!present) {
      check('D–F', false, 'blocked by missing preset move');
      continue;
    }
    const expected = usePreset ? ['fear', 'fear'] : [];
    if (state.attempts.map(r => r.reason).join() !== expected.join()) throw new Error('unexpected preset');
    for (let i = state.attempts.length; i < 3; i++) {
      apply(state, { action: 'stuck', input: { ...example, id: 'replay-' + i, reason: 'reach' } });
    }
    const baseline = await read(slate, state);
    const memory = matchMemory(entries(state), baseline.best.steps);
    const avoid = await read(slate, state, 'avoid');
    const practice = await read(slate, state, 'practice');
    const extra = avoid.best.metrics.steps - baseline.best.metrics.steps;
    const sameStep = state.attempts.every(r => r.step === example.step && r.holdId === example.holdId
      && r.routeId === 'coral' && r.heightCm === 162 && r.signature === example.signature);
    check('D', sameStep && memory?.entry.times === 3 && hits(baseline.best) >= 1 && hits(avoid.best) === 0
      && extra <= 2 && hits(practice.best) >= 1 && hits(practice.best) === practice.best.metrics.practiceHits.length,
    `Slate hits baseline/avoid/practice ${hits(baseline.best)}/${hits(avoid.best)}/${hits(practice.best)} · extra moves ${extra}`);

    const reviewed = source.hints.some(h => h.startsWith('step 4 joint strain ')) && source.first !== source.best;
    const finalReview = reflection(baseline.best,
      agentSchema.parse({ routeId: 'slate', heightCm: 162, goals: ['stable'] }), goalWeights(['stable']));
    const slateWarning = baseline.best.metrics.maxReach <= REACH_LIMIT || finalReview.hints.some(h => h.includes('maxReach'));
    check('E', source.first.metrics.maxReach <= REACH_LIMIT && reviewed
      && source.best.metrics.maxReach <= REACH_LIMIT && slateWarning,
    `Coral before/after ${source.first.metrics.maxReach.toFixed(3)}/${source.best.metrics.maxReach.toFixed(3)} · ${source.hints.join(', ')} · Slate ${finalReview.hints.join(', ') || 'no warnings'}`);

    const checks: [Fixture, Beta, string?][] = [
      [coral, source.best, 'source'], [coral, (await read(coral, state)).best], [tall, (await read(tall, state)).best],
      [slate, baseline.best], [tallSlate, (await read(tallSlate, state)).best],
      [slate, avoid.best, 'avoid'], [slate, practice.best, 'practice'],
    ];
    check('F', checks.every(([f, plan]) => complete(f, plan)),
      'Start to Top · mobility ' + checks.map(([f, plan, mode]) =>
        [f.route.id, f.graph.heightCm, mode].filter(Boolean).join('/') + '=' + plan.metrics.mobNeed).join(' '));
  }
  console.log('Stop reason', failures ? 'failed_checks' : 'complete', '· failed', failures, '· external requests 0');
  if (failures) process.exitCode = 1;
}

main().catch(error => {
  console.error('Rehearsal stopped', error instanceof Error ? error.message : 'unknown failure', '· external requests 0');
  process.exitCode = 1;
});
