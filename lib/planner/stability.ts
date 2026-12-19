import type { Beta, Crux, Personal } from '../types';
import type { Edge } from './moveFeatures';
import { gripMultiplier } from './experience';

export const REACH_LIMIT = 0.92;
export const SWING_LIMIT = 0.8;
export const STRAIN_LIMIT = 0.8;
export const LOCK_LIMIT = 0.5;
export const EXTENSION_TARGET = 0.8;

/** The motion solver can change rest positions and effort, never the
 * graph's contact demands. Use the same order before and after refinement. */
export function comparePlans(a: Beta, b: Beta) {
  const x = a.metrics, y = b.metrics;
  return x.peakBand - y.peakBand
    || Math.min(EXTENSION_TARGET, y.armExtension) - Math.min(EXTENSION_TARGET, x.armExtension)
    || x.warningCount - y.warningCount
    || (a.stable && b.stable ? x.demandingMoves.length - y.demandingMoves.length : 0)
    || a.totalCost - b.totalCost || x.steps - y.steps;
}

// Each extra warning (reach, swing, or both) outranks all ordinary bands.
const BANDS_PER_WARNING = 20;

export function demanding(risk: { warnings: number; peak: number }, strain: number) {
  return risk.warnings > 0 || risk.peak > 1 || strain >= STRAIN_LIMIT;
}

/**
 * Dimensionless planning heuristics, not fall probabilities. A value near one
 * marks a demanding move. Use coarse bands so a tiny change in a sampled pose
 * cannot justify a long detour. Keep the continuous loads for tie-breaking.
 */
export function stability(e: Edge, personal: Personal) {
  const reach = e.reachRatio / (personal.reachMult[e.reachKey] ?? 1);
  const grip = e.gripCost * gripMultiplier(personal, e.limb, e.gripShape);
  // A foot move leaves both hands available. Scale each grip by the
  // climber's history before sharing the load between them.
  const supports = e.supportGrips.map((h, i) =>
    h.cost * gripMultiplier(personal, e.li === 0 || i === 1 ? 'RH' : 'LH', h.shape));
  const supporting = supports.reduce((sum, cost) => sum + cost, 0) / supports.length;
  const load: Record<Crux['factor'], number> = {
    reach: Math.max(0, 1 + (reach - REACH_LIMIT) / (REACH_LIMIT - 0.7)),
    swing: e.barnDoor / SWING_LIMIT,
    support: Math.max((e.offBase ?? 0) / 1.5, e.crossed ? 0.9 : 0, Math.sqrt((e.supportCost ?? 0) / 4),
      Math.max(0, e.stanceWidth / personal.mobility - 2.5) / 2),
    strain: e.strain / STRAIN_LIMIT,
    lock: e.lockOff / LOCK_LIMIT,
    grip: Math.max(grip, supporting) / 0.9,
    step: Math.max(0, 0.8 + 2 * (e.highToe ?? -1), e.footRaise / (0.4 * personal.mobility),
      (e.stepUp ?? 0) / (0.75 * personal.mobility), Math.sqrt((e.travelCost ?? 0) / 5)),
  };
  let factor: Crux['factor'] = 'reach';
  let exposure = 0;
  for (const key of Object.keys(load) as Crux['factor'][]) {
    if (load[key] > load[factor]) factor = key;
    // Several simultaneous demands, or repeated hard moves, add up even
    // when the route has an unavoidable crux elsewhere.
    exposure += load[key] ** 4;
  }
  // Reaching from a balanced stance differs from making the same reach
  // while resisting a swing. Allow half a hip width for a normal transfer.
  const imbalance = Math.max(load.swing, Math.min(1, Math.max(0, e.releaseGap - 0.5)));
  const armDemand = Math.max(supporting / 0.9, load.lock, e.li < 2 ? load.reach : 0);
  exposure += (imbalance * armDemand) ** 2;
  const peak = load[factor];
  // Preserve the existing reach and swing targets wherever jointly possible.
  // An unavoidable high start must not hide an avoidable reach further up.
  const warnings = Number(reach > REACH_LIMIT) + Number(e.barnDoor >= SWING_LIMIT);
  const band = warnings * BANDS_PER_WARNING + Math.min(BANDS_PER_WARNING - 1, Math.ceil(10 * peak));
  return { factor, peak, band, exposure, warnings, reach, grip, supports, imbalance };
}
