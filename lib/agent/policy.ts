import { z } from 'zod';
import type { AgentRequest } from '../contracts';
import { EXTENSION_TARGET, REACH_LIMIT, STRAIN_LIMIT, SWING_LIMIT } from '../planner/stability';
import { DEFAULT_WEIGHTS, type Beta, type Weights } from '../types';

const line = z.string().trim().min(1).max(240);
const languages = { ja: line.regex(/[ぁ-んァ-ヶ一-龯]/u), en: line.regex(/[a-zA-Z]/) };
export const finalSchema = z.strictObject({
  selectedBetaId: z.enum(['A', 'B', 'C']),
  keyStepNotes: z.array(z.strictObject({ stepIndex: z.int().positive(), ...languages })).max(3),
  summary: z.strictObject(languages),
});
export type Final = z.infer<typeof finalSchema>;
const holdIds = (note: { ja: string; en: string }) =>
  (note.ja + ' ' + note.en).match(/\b[A-Z]\d+\b/gi) ?? [];

export const label = (index: number) => String.fromCharCode(65 + index);

function warningCounts(beta: Beta) {
  let reaches = 0, swings = 0;
  for (const step of [...beta.entry.slice(1), ...beta.steps.slice(1)]) {
    if (step.reachRatio > REACH_LIMIT) reaches++;
    if ((step.coordination?.barnDoor ?? 0) >= SWING_LIMIT) swings++;
  }
  return { reaches, swings };
}

// Even with equal totals, a revised plan could replace a swing with a
// second near-limit reach. Check each kind separately, including setup.
export function canRecommend(candidate: Beta, baseline: Beta) {
  const a = candidate.metrics, b = baseline.metrics;
  const next = warningCounts(candidate), previous = warningCounts(baseline);
  return a.peakBand <= b.peakBand && a.warningCount <= b.warningCount
    && a.demandingMoves.length <= b.demandingMoves.length
    && a.maxReach <= Math.max(REACH_LIMIT, b.maxReach)
    && a.armExtension >= Math.min(EXTENSION_TARGET, b.armExtension)
    && (a.maxStrain < STRAIN_LIMIT || a.maxStrain <= b.maxStrain)
    && next.reaches <= previous.reaches && next.swings <= previous.swings
    && a.avoidHits.length <= b.avoidHits.length
    && (!b.practiceHits.length || a.practiceHits.length > 0);
}

/** A revised search may improve its second option while regressing its
 * first. Keep alternatives visible, but only promote an eligible plan. */
export function reviewedCandidates(baseline: Beta, revised: Beta[], previous: Beta[] = [baseline]) {
  if (previous.some(b => b.metrics.practiceHits.length) && !revised.some(b => b.metrics.practiceHits.length)) return [];
  const best = revised.find(b => canRecommend(b, baseline));
  return best ? [best, ...revised.filter(b => b !== best)] : [];
}

export function validFinal(result: Final, betas: Beta[]) {
  const b = betas.find((_, i) => label(i) === result.selectedBetaId);
  if (!b || !canRecommend(b, betas[0])) return false;
  const keys = b.steps.filter(s => s.isKey);
  if (!holdIds(result.summary).every(id => b.steps.some(s => id === s.to || id === s.from))) return false;
  return result.keyStepNotes.length === keys.length && keys.every(s => result.keyStepNotes.some(n => {
    if (n.stepIndex !== s.index) return false;
    return holdIds(n).every(id => id === s.to || id === s.from);
  }));
}

const weights = z.strictObject(Object.fromEntries(Object.keys(DEFAULT_WEIGHTS).map(k => [k, z.number().optional()])));
export const schemas = {
  set_weights: z.strictObject({ weights }),
  review_betas: z.strictObject({ replan: z.boolean(), weights }),
  finalize: finalSchema,
};
export type Tool = keyof typeof schemas;

// Preserve user priorities, the absolute upper limit and hard planner checks.
// During review only hint-related weights may change.
export function boundedWeights(base: Weights, proposed: Partial<Weights>, ceiling?: Weights) {
  const next = { ...base };
  for (const key of Object.keys(base) as (keyof Weights)[]) {
    next[key] = Math.min(5, ceiling?.[key] ?? base[key] * 1.5,
      Math.max(base[key], proposed[key] ?? base[key]));
  }
  return next;
}

export function reflection(b: Beta, req: AgentRequest, w: Weights, batch: Beta[] = [b]) {
  const hints: string[] = [];
  const raise = new Set<keyof Weights>();
  const m = b.metrics;
  if (m.maxReach > REACH_LIMIT) {
    hints.push(`best candidate maxReach ${m.maxReach.toFixed(2)} exceeds target ${REACH_LIMIT}`);
    raise.add('reach');
  }
  if (m.avoidHits.length) {
    hints.push(`avoid signature still used at step ${m.avoidHits[0]}`);
    raise.add('avoid');
  }
  if (req.choice?.mode === 'practice' && !batch.some(x => x.metrics.practiceHits.length))
    hints.push('no similar move in these candidates');
  if (m.handStreak >= 3) {
    hints.push(`hands-only streak of ${m.handStreak} moves, step up first`);
    raise.add('reach');
  }
  const barn = b.steps.find(s => (s.coordination?.barnDoor ?? 0) >= SWING_LIMIT);
  if (barn) {
    hints.push(`step ${barn.index} barn-door risk ${barn.coordination!.barnDoor.toFixed(2)}`);
    raise.add('barn');
  }
  const strain = b.steps.find(s => s.strain >= STRAIN_LIMIT);
  if (strain) {
    hints.push(`step ${strain.index} joint strain ${strain.strain.toFixed(2)} (${strain.strainJoint})`);
    raise.add('strain');
  }
  const adjusted = { ...w };
  for (const key of raise) adjusted[key] = Math.min(5, adjusted[key] * 1.5);
  return { hints, adjusted };
}
