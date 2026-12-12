import type { RouteFile, Step } from '../types';
import { jointOf, type BodyDims } from './anthropometry';
import { distance } from './feasibility';

/** Planted hands at the resting poses, including START. This is distinct
 * from the moving limb's reach at its first contact with the next hold. */
export function armExtension(route: RouteFile, dims: BodyDims, steps: Step[]) {
  const points = new Map(route.holds.map(h => [h.id, h.handPoint]));
  const ratios = steps.map(({ after }) => (['LH', 'RH'] as const).map(limb =>
    distance(jointOf(limb, after.hip, dims), points.get(after.holds[limb])!) / dims.armMax));
  const sorted = ratios.flat().sort((a, b) => a - b);
  return { ratios, median: (sorted[steps.length - 1] + sorted[steps.length]) / 2 };
}
