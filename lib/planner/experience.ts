import type { Sequence } from '../contracts';
import type { Limb, Personal, Shape, StuckReason } from '../types';
import type { Edge } from './moveFeatures';
import { parseSignature } from './signature';

type Evidence = { failures: number; successes: number; recent: number };
type History = Record<string, Evidence>;
export type Experience = {
  positions: History;
  patterns: History;
  fear: History;
  footwork: History;
  grips: Partial<Record<Shape, History>>;
};

type Move = Sequence['moves'][number];
type Observation = Pick<Move, 'signature' | 'shape'> & Partial<Pick<Move, 'from' | 'to'>>;
type Outcome = { reason: StuckReason; moves: Observation[] } | { reason?: undefined; moves: Move[] };

/** Inputs are ordered events. Count a repeated feature at most once per
 * send, so a route with many jugs is still one successful attempt. */
export function summarizeExperience(events: Iterable<Outcome>): Experience | undefined {
  const x: Experience = { positions: {}, patterns: {}, fear: {}, footwork: {}, grips: {} };
  let observed = false;
  for (const { reason, moves } of events) {
    const seen = new Set<Evidence>();
    const record = (table: History, key: string) => {
      const e = table[key] ??= { failures: 0, successes: 0, recent: 0 };
      if (seen.has(e)) return;
      observed = true;
      seen.add(e);
      if (reason) e.failures++;
      else e.successes++;
      e.recent = (e.recent + (reason ? 1 : -1)) / 2;
    };
    for (const m of moves) {
      const { limb, dir } = parseSignature(m.signature);
      if (m.from && m.to) record(x.positions, m.from + '>' + m.to);
      if (reason !== 'footwork') record(x.patterns, m.signature);
      if (!reason || reason === 'fear') record(x.fear, limb + ':' + dir);
      if (!reason || reason === 'footwork') record(x.footwork, m.signature);
      if (!reason || reason === 'grip') record(x.grips[m.shape] ??= {}, limb);
    }
  }
  return observed ? x : undefined;
}

/** Positive values indicate difficulty. Blend the entire record with an
 * exponentially weighted recent trend, then shrink small samples to zero. */
function difficulty(e?: Evidence) {
  if (!e) return 0;
  const n = e.failures + e.successes;
  const confidence = n / (n + 3);
  return confidence * ((e.failures - e.successes) / n + e.recent) / 2;
}

export function gripMultiplier(personal: Personal, limb: Limb, shape: Shape) {
  const sides = personal.experience?.grips[shape];
  if (!sides) return personal.gripMult[shape] ?? 1;
  // A right-hand slip says nothing about the left hand or either shoe.
  const score = difficulty(sides[limb]);
  return 1 + (score < 0 ? 0.3 * score : score);
}

/** A small adjustment to effort only. The feasibility checks and stability
 * bands continue to apply even to a previously successful transition. */
export function experienceCost(edge: Edge, personal: Personal) {
  const x = personal.experience;
  if (!x || edge.fromHold === null) return 0;
  const position = difficulty(x.positions[edge.from + '>' + edge.to]);
  const pattern = difficulty(x.patterns[edge.signature]);
  const fear = Math.max(0, difficulty(x.fear[edge.reachKey]));
  const footing = Math.max(0, difficulty(x.footwork[edge.signature]));
  const imbalance = Math.min(1, Math.max(edge.barnDoor, edge.releaseGap - 0.5, 0));
  const step = Math.min(1, Math.max(imbalance, edge.stepUp, edge.offBase, Math.sqrt(edge.supportCost / 4)));
  const adjustment = 0.5 * position + 0.15 * pattern + 0.2 * (fear * imbalance + footing * step);
  return Math.max(-0.2, Math.min(0.8, adjustment));
}
