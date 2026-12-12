import { bodyDims } from './anthropometry';
import { solveOffset, type Solution } from './limb';

export const DEPTHS = [0.11, 0.15, 0.2, 0.24] as const;
type Cell = Pick<Solution, 'mobNeed' | 'strain' | 'strainJoint'> & { jointX: number };

/** Normalized right-side maps. Compute only cells queried by the grid search. */
export class ReachMap {
  private readonly grid = new Array<Cell | null | undefined>(131 * 131);
  private readonly dims;
  constructor(readonly arm: boolean, readonly depth: number, ape: number) {
    this.dims = bodyDims(100, ape);
  }
  private at(x: number, y: number) {
    const i = (y + 65) * 131 + x + 65;
    if (this.grid[i] === undefined) {
      const s = solveOffset(this.dims, this.arm, 100 * this.depth, x, y);
      this.grid[i] = s && { mobNeed: s.mobNeed, strain: s.strain, strainJoint: s.strainJoint, jointX: s.joint.x };
    }
    return this.grid[i];
  }
  lookup(x: number, y: number) {
    if (Math.abs(x) >= 65 || Math.abs(y) >= 65) return null;
    const i = Math.floor(x), j = Math.floor(y);
    const a = this.at(i, j);
    if (!a) return null;
    const b = this.at(i + 1, j);
    if (!b) return null;
    const c = this.at(i, j + 1);
    if (!c) return null;
    const d = this.at(i + 1, j + 1);
    if (!d) return null;
    const u = x - i, v = y - j;
    return {
      jointX: (1 - v) * ((1 - u) * a.jointX + u * b.jointX) + v * ((1 - u) * c.jointX + u * d.jointX),
      mobNeed: Math.max(a.mobNeed, b.mobNeed, c.mobNeed, d.mobNeed),
      strain: (1 - v) * ((1 - u) * a.strain + u * b.strain) + v * ((1 - u) * c.strain + u * d.strain),
      strainJoint: a.strainJoint,
    };
  }
}

export function makeMaps(ape: number) {
  return DEPTHS.map(depth => ({ arm: new ReachMap(true, depth, ape), leg: new ReachMap(false, depth, 1) }));
}
