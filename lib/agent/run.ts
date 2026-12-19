import type { z } from 'zod';
import type { AgentRequest } from '../contracts';
import { transaction } from '../neo4j/driver';
import { coaching } from '../neo4j/knowledge';
import { saveRecommendation } from '../neo4j/planner';
import { graphMatchMemory, graphSimilar } from '../neo4j/similarity';
import { candidates } from '../planner/engine/candidates';
import { goalWeights, type CostCtx } from '../planner/cost';
import { holdType, matchMemory, parseSignature, similar } from '../planner/signature';
import { firstDivergence } from '../planner/steps';
import { aiConfig, requireModel } from '../server/ai';
import { Budget, RequestError } from '../server/limits';
import { updateMemory } from '../server/memory';
import { planner, type Emit } from '../server/plan';
import { profile, routeFor } from '../server/profiles';
import { MOBILITY_VALUE, type Beta, type ToolSource, type Weights } from '../types';
import { coachNote } from './coach';
import { nebius } from './model';
import { boundedWeights, canRecommend, label, reflection, reviewedCandidates, type schemas, validFinal, type Tool } from './policy';

type Text = { ja: string; en: string };
const summary = (b: Beta, i: number) => ({
  betaId: b.betaId, steps: b.metrics.steps, totalCost: b.totalCost, maxReach: b.metrics.maxReach,
  matches: b.metrics.matches, avoidHits: b.metrics.avoidHits.length, practiceHits: b.metrics.practiceHits.length,
  recommended: i === 0, crux: b.metrics.crux, demandingMoves: b.metrics.demandingMoves.length,
});
const coachKey = (sig: string) => {
  const { limb, dir } = parseSignature(sig);
  return (limb.endsWith('H') ? 'hand' : 'foot') + '|' + dir;
};

// Stable beta IDs embed body measurements. Build a fresh allowlist here for
// both decisions, with no graph IDs, coordinates, signatures or training data.
function observation(b: Beta, i: number) {
  const m = b.metrics;
  return {
    betaId: label(i), steps: m.steps, cost: +b.totalCost.toFixed(2), maxReach: +m.maxReach.toFixed(3),
    maxStrain: +m.maxStrain.toFixed(3), swingMoves: m.barnDoorSteps.length, lockMoves: m.lockOffSteps.length,
    demandingMoves: m.demandingMoves.length, reachAndSwingWarnings: m.warningCount,
    repeatedArmEffort: +m.fatigue.cost.toFixed(2),
    matches: m.matches, avoidHits: m.avoidHits.length, practiceHits: m.practiceHits.length,
  };
}
function changes(before: Weights, after: Weights) {
  return (Object.keys(before) as (keyof Weights)[]).filter(k => before[k] !== after[k])
    .map(k => k + ' ' + before[k] + ' → ' + +after[k].toFixed(2)).join(', ');
}

export async function runAgent(req: AgentRequest, budget: Budget, emit: Emit, start = performance.now()) {
  budget.signal.throwIfAborted();
  const required = requireModel();
  let config = aiConfig('agent');
  if (required && !config) throw new RequestError(503, 'llm_not_configured');
  const timeout = Math.min(28000, Math.max(1, Number(process.env.AGENT_TIMEOUT_MS) || 25000));
  const remaining = () => timeout - (performance.now() - start);
  const signal = AbortSignal.any([budget.signal, AbortSignal.timeout(Math.max(0, Math.floor(remaining())))]);
  function call(name: string, source: ToolSource = 'server', args: unknown = {}) {
    budget.signal.throwIfAborted();
    emit({ type: 'tool_call', name, source, args });
  }
  function result(name: string, source: ToolSource, summary: Text, hints?: string[]) {
    emit({ type: 'tool_result', name, source, summary, hints });
  }

  emit({ type: 'plan', text: { ja: '記録を確認して、体格に合う動きを探します。', en: 'Check previous attempts and find moves that fit your reach.' } });
  call('get_climber_memory');
  const mobility = MOBILITY_VALUE[req.mobility];
  const mem = await updateMemory(budget, [{ action: 'mobility', input: mobility }]);
  const checkMemory = req.checkMemory && !req.choice && mem.entries.length > 0;
  const count = mem.entries.length;
  result('get_climber_memory', mem.storage, { ja: `記録した動き ${count} 件`, en: `${count} remembered moves` });
  if (mem.storage === 'local') emit({ type: 'fallback', scope: 'memory', reason: 'local_record' });
  const plan = planner(mem.demo.engine, budget, emit);
  if (!required && mem.demo.agentMode === 'local') config = null;
  if (!config) emit({ type: 'fallback', scope: 'agent', reason: mem.demo.agentMode === 'local' ? 'local_policy' : 'not_configured' });

  // A failed decision ends paid work for this request. A required live demo
  // surfaces the error instead of labeling an offline plan as a model run.
  const objective = { goals: req.goals, preference: req.choice?.mode };
  async function decide<K extends Tool>(name: K, input: object,
    validate?: (v: z.output<(typeof schemas)[K]>) => boolean) {
    if (!config) return;
    call(name, 'nebius');
    try {
      if (remaining() <= 0) throw new RequestError(504, 'timeout');
      const output = await nebius(config, budget, name, { ...objective, ...input }, signal);
      if (validate && !validate(output)) throw new RequestError(502, 'invalid_tool_output');
      return output;
    } catch (err) {
      budget.signal.throwIfAborted();
      const failure = err instanceof RequestError ? err : undefined;
      const reason = signal.aborted ? 'timeout' : failure?.message ?? 'model_unavailable';
      result(name, 'nebius', { ja: '判断を取得できませんでした。', en: 'Decision unavailable.' });
      if (required) {
        const code = ['timeout', 'rate_limited', 'auth_failed', 'invalid_tool_output'].includes(reason)
          ? reason : 'unavailable';
        throw new RequestError(failure?.status ?? 502, 'llm_' + code, failure?.retryAfter);
      }
      config = null;
      emit({ type: 'fallback', scope: 'agent', reason });
    }
  }

  call('get_route');
  const route = routeFor(req.routeId);
  result('get_route', 'server', { ja: `${route.name.ja} · ${route.holds.length} ホールド`, en: `${route.name.en} · ${route.holds.length} holds` });
  call('ensure_profile');
  const p = await profile(req.routeId, req.heightCm, req.ape);
  const states = Object.keys(p.graph.states).length;
  const edges = Object.values(p.graph.edges).reduce((n, a) => n + a.length, 0);
  result('ensure_profile', 'server', { ja: `${states} 姿勢 · ${edges} 動作`, en: `${states} poses · ${edges} moves` });

  async function lookup<T>(name: string, remote: () => Promise<T>, local: () => T, describe: (value: T) => Text) {
    call(name);
    if (mem.storage === 'neo4j') {
      try {
        const value = await remote();
        result(name, 'neo4j', describe(value));
        return value;
      } catch {
        budget.signal.throwIfAborted();
        emit({ type: 'fallback', scope: 'memory', reason: 'local_similarity' });
      }
    }
    const value = local();
    result(name, 'local', describe(value));
    return value;
  }
  const choice = req.choice;
  const table = choice ? await lookup('similar_moves', () => graphSimilar(budget, choice.signature),
    () => similar(choice.signature), moves => ({
      ja: `類似パターン ${Object.keys(moves).length} 件`, en: `${Object.keys(moves).length} similar patterns`,
    })) : {};
  const avoid = choice?.mode === 'avoid' ? table : {};
  const practice = choice?.mode === 'practice' ? table : {};

  // Optional mode avoids paid calls until a pending cross-route choice is
  // resolved. Required mode uses the same sanitized inputs even in this pass.
  const defer = checkMemory && !required;
  let weights = goalWeights(req.goals);
  if (config && !defer) {
    const holds: Record<string, number> = {};
    for (const hold of route.holds) holds[holdType(hold)] = (holds[holdType(hold)] ?? 0) + 1;
    const initial = await decide('set_weights', { weights, holds });
    if (initial) {
      const next = boundedWeights(weights, initial.weights);
      const diff = changes(weights, next);
      result('set_weights', 'nebius', { ja: diff || '目標の重みを維持', en: diff || 'Keep goal weights.' });
      weights = next;
    }
  }

  let betas: Beta[] = [];
  let lastContext: CostCtx;
  for (let round = 1; round <= 2; round++) {
    if (round === 2) emit({ type: 'plan', text: {
      ja: '負担の大きい動きを見直し、再計算します。',
      en: 'Review the difficult moves and search again.',
    } });
    call('plan_betas', 'server', { weights, round });
    const ctx: CostCtx = { w: weights, stable: req.goals.includes('stable'), avoid, practice, personal: { ...mem.personal, mobility } };
    const results = await plan(route, p, ctx, 3, round);
    const batch = betas.length ? reviewedCandidates(betas[0], results, betas) : results;
    const best = batch[0];
    const source = results[0]?.engine === 'neo4j' ? 'neo4j' : 'local';
    if (betas.length && !best) {
      result('plan_betas', source, { ja: '初回の安全な候補を維持', en: 'Keep the safer first search.' });
      break;
    }
    if (!best) {
      result('plan_betas', source, { ja: '手順が見つかりません', en: 'No reachable sequence' }, ['unreachable']);
      emit({ type: 'error', message: 'unreachable', requests: budget.used });
      return;
    }
    betas = batch;
    lastContext = ctx;
    const { hints, adjusted } = reflection(best, req, weights, batch);
    const reach = best.metrics.maxReach.toFixed(2);
    result('plan_betas', source, {
      ja: `候補 ${betas.length} · ${best.metrics.steps} 手 · 最大リーチ ${reach}`,
      en: `${betas.length} candidates · ${best.metrics.steps} moves · max reach ${reach}`,
    }, hints);
    if (!hints.length || round === 2) break;
    const review = defer ? undefined : await decide('review_betas', {
      candidates: betas.map(observation), hints, current: weights, suggested: adjusted,
    });
    if (review) {
      const proposed = boundedWeights(weights, review.weights, adjusted);
      const next = changes(weights, proposed) ? proposed : adjusted;
      const diff = changes(weights, next);
      result('review_betas', 'nebius', review.replan
        ? { ja: '再計算 ' + diff, en: 'Replan ' + diff } : { ja: '現在の候補を維持', en: 'Keep these candidates.' });
      if (!review.replan) break;
      weights = next;
    } else weights = adjusted;
  }

  if (betas.length > 1) {
    const [a, b] = betas;
    call('compare_betas', 'server', { betaIdA: a.betaId, betaIdB: b.betaId });
    const i = firstDivergence(a, b) ?? 0;
    const diff = [a.steps[i]?.to, b.steps[i]?.to].join(' / ');
    result('compare_betas', 'server', { ja: `${i} 手目で分岐 · ${diff}`, en: `Split at move ${i} · ${diff}` });
  }

  const findMemory = (beta: Beta) => lookup('match_memory',
    () => graphMatchMemory(budget, mem.entries, beta.steps), () => matchMemory(mem.entries, beta.steps),
    match => ({ ja: `一致した動き ${match?.steps.length ?? 0} 件`, en: `${match?.steps.length ?? 0} matching moves` }));
  let memory = defer ? await findMemory(betas[0]) : undefined;
  call('get_coaching');
  const keys = betas.flatMap(b => b.steps.filter(s => s.isKey || s.matches?.mode === 'practice').map(s => ({
    betaId: b.betaId, step: s, shape: parseSignature(s.signature!).type, signature: coachKey(s.signature!),
    reason: mem.entries.find(e => e.signature === choice?.signature)?.reasons[0] ?? 'reach',
  })));
  const tips = !memory && mem.storage === 'neo4j' ? await transaction(budget, q => coaching(q,
    keys.map(({ shape, signature, reason }) => ({ shape, signature, reason }))), 2000, true).catch(() => {
    budget.signal.throwIfAborted();
    emit({ type: 'fallback', scope: 'memory', reason: 'local_coaching' });
  }) : undefined;
  const notes = keys.map(({ betaId, step, shape, signature }) => {
    const tip = tips?.get(shape + ':' + signature);
    const note = coachNote(step, shape, mobility, tip?.ja && tip.en ? tip : undefined);
    if (step.matches?.mode === 'practice' && tip?.tech && tip.cueJa && tip.cueEn && !note.refs.includes('tech:' + tip.tech)) {
      note.ja += tip.cueJa;
      note.en += ' ' + tip.cueEn;
      note.refs.push('tech:' + tip.tech);
    }
    return { ...note, betaId, stepIndex: step.index };
  });
  result('get_coaching', tips ? 'neo4j' : 'local', { ja: `${notes.length} 手の解説`, en: `Notes for ${notes.length} moves` });

  // Only template cues may leave the server. In particular, do not forward
  // arbitrary graph text, personal records or internal candidate identifiers.
  const final = config && !memory ? await decide('finalize', {
    candidates: betas.flatMap((b, i) => canRecommend(b, betas[0]) ? [{
      ...observation(b, i), keys: b.steps.filter(s => s.isKey).map(s => ({
        stepIndex: s.index, to: s.to, advice: coachNote(s, parseSignature(s.signature!).type, mobility).en,
      })),
    }] : []),
  }, value => validFinal(value, betas)) : undefined;
  const selected = final ? betas.find((_, i) => label(i) === final.selectedBetaId)! : betas[0];
  if (final) result('finalize', 'nebius', final.summary);
  else {
    call('finalize', 'local');
    result('finalize', 'local', { ja: '手順と要所の解説をまとめました。', en: 'The sequence and key moves are ready.' });
  }
  const ordered = [selected, ...betas.filter(b => b !== selected)].map(b => ({
    ...b, policy: (final ? 'llm' : 'local') as Beta['policy'], ...(final ? { provider: 'nebius' as const } : {}),
  }));
  // A different safe recommendation may match a different saved move.
  if (checkMemory && (!defer || selected !== betas[0])) memory = await findMemory(selected);
  if (selected.engine === 'neo4j') await saveRecommendation(budget, p, selected, choice?.mode).catch(() => {
    budget.signal.throwIfAborted();
    emit({ type: 'fallback', scope: 'engine', reason: 'recommendation_not_saved' });
  });
  emit({ type: 'beta', beta: ordered[0] });
  // A rehearsal may revisit a previous attempt on another candidate.
  // Mark only an exact match, without changing the model's chosen order.
  const previous = !checkMemory && !choice && mem.attempts.findLast(a =>
    a.routeId === req.routeId && a.heightCm === req.heightCm);
  const items = ordered.map((b, i) => {
    const match = previous ? b.steps.find(s => s.signature === previous.signature && s.to === previous.holdId) : undefined;
    return { ...summary(b, i), ...(match?.to ? { repeat: { index: match.index, hold: match.to } } : {}) };
  });
  emit({ type: 'candidates', items, betas: ordered });

  const baseline = choice?.mode === 'avoid'
    ? (await candidates(route, p.graph, { ...lastContext!, avoid: {} }))[0] : undefined;
  const oldHits = baseline?.steps.filter(s => s.signature && avoid[s.signature]).length ?? 0;
  for (const b of ordered) {
    const split = baseline && oldHits > b.metrics.avoidHits.length ? firstDivergence(baseline, b) : null;
    for (const step of b.steps.slice(1)) {
      const note = notes.find(n => n.betaId === b.betaId && n.stepIndex === step.index)
        ?? coachNote(step, parseSignature(step.signature!).type, mobility);
      const override = b.betaId === selected.betaId && final?.keyStepNotes.find(n => n.stepIndex === step.index);
      let { ja, en } = override || note;
      if (split === step.index) {
        ja = `似た動きを減らすため、${split} 手目から手順を変えます。` + ja;
        en = `The sequence changes at move ${split} to reduce similar moves. ` + en;
      }
      emit({ type: 'explanation', stepIndex: step.index, ja, en, refs: [b.betaId, ...note.refs] });
    }
  }
  emit({ type: 'done', timingMs: Math.round(performance.now() - start), requests: budget.used,
    ...(memory ? { memory } : {}) });
}
