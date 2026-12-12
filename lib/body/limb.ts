import type { Limb, Vec } from '../types';
import { isHand, jointOf, type BodyDims } from './anthropometry';
import { MOBILITIES, ROM, thetaMax } from './rom';

export type StrainJoint = 'elbow' | 'knee' | 'shoulder' | 'hip';
export type Solution = {
  joint: Vec & { z: number };
  psi: number;
  mobNeed: number;
  strain: number;
  strainJoint: StrainJoint;
};

// The planner always uses the strict optimum. Playback may inspect all
// feasible swivel angles, or ask for a diagnostic pose after a failed solve.
type DisplayOptions = { collect?: Solution[]; diagnostic?: boolean };

const DEG = 180 / Math.PI;
const ANGLES = Array.from({ length: 36 }, (_, i) => ({
  psi: i * 10, cos: Math.cos(i * 10 / DEG), sin: Math.sin(i * 10 / DEG),
}));
const acos = (v: number) => Math.acos(Math.max(-1, Math.min(1, v))) * DEG;

const KNEE_RADIUS = 0.03; // fraction of height

export function straddlesHips(d: BodyDims, hipX: number, lf: Vec, rf: Vec) {
  return lf.x < hipX - d.hipW / 2 && rf.x > hipX + d.hipW / 2;
}

/** Front-facing stance heuristic for feet outside both hips. Knee offsets
 * are measured outward from the pelvis centre. Allow a unilateral pivot.
 * Require more clearance as the feet spread, capped once the thighs
 * are already well apart so a long lateral step is still possible. */
export function kneesFit(d: BodyDims, footSpan: number, left: number, right: number) {
  const minGap = Math.max(2 * KNEE_RADIUS * d.H, Math.min(2 * d.hipW, footSpan - 2 * d.hipW));
  return Math.max(left, right) >= d.hipW / 2 && left + right >= minGap;
}

function torsoFront(d: BodyDims, z: number, y: number, x: number, pad: number) {
  if (y < -0.06 * d.H - pad || y > d.torso + 0.04 * d.H + pad) return Infinity;
  const f = Math.min(1, Math.max(0, y / d.torso));
  if (Math.abs(x) > d.H * (0.1 + f * 0.0295) + pad) return Infinity;
  return (z - 0.06 * d.H) * (1 - f) + (d.dS - 0.065 * d.H) * f;
}

/** Coordinates relative to the hip, mirrored so +x is always outwards. */
export function solveOffset(d: BodyDims, arm: boolean, hipZ: number, dx: number, dy: number,
  mobility = 1.2, prevPsi?: number, sufficientMobility?: number, display?: DisplayOptions): Solution | null {
  const a = arm ? d.upperArm : d.thigh, b = arm ? d.foreArm : d.shank;
  const jx = (arm ? d.shoulderW : d.hipW) / 2, jy = arm ? d.torso : 0, jz = arm ? d.dS : hipZ;
  const planar2 = dx * dx + dy * dy;
  const diagnostic = display?.diagnostic;
  if (!diagnostic && planar2 > 0.95 ** 2 * ((a + b) ** 2 - jz ** 2)) return null;
  const ex = jx + dx, ey = jy + dy;
  if (!diagnostic && torsoFront(d, hipZ, ey, ex, 0) < 0.06 * d.H) return null;
  const dist2 = planar2 + jz * jz;
  const limits = arm ? ROM.arm : ROM.leg;
  const phi = acos((dist2 - a * a - b * b) / (2 * a * b));
  if (!diagnostic && phi > limits[2].bend) return null;
  const dist = Math.sqrt(dist2), ux = dx / dist, uy = dy / dist, uz = -jz / dist;
  const along = (a * a - b * b + dist2) / (2 * dist);
  const cx = ux * along, cy = uy * along, cz = uz * along;
  const h = Math.sqrt(Math.max(0, a * a - along * along));
  // Project the outward unit vector onto the swivel plane. jz > 0 prevents a zero norm.
  const norm = Math.sqrt(uy * uy + uz * uz);
  const e1x = h * norm, e1y = -h * ux * uy / norm, e1z = -h * ux * uz / norm;
  const e2y = h * uz / norm, e2z = -h * uy / norm;
  const pad = d.H * (arm ? 0.025 : KNEE_RADIUS);
  const collides = (x: number, y: number, z: number) => {
    const front = torsoFront(d, hipZ, y, x, pad);
    return z >= front - pad && z <= front + d.H * 0.13 + pad;
  };
  let best: Solution | null = null;
  let score = Infinity;
  for (const { psi, cos, sin } of ANGLES) {
    let violations = 0;
    const rz = cz + cos * e1z + sin * e2z, z = jz + rz;
    if (z < pad) {
      if (!diagnostic) continue;
      violations++;
    }
    const ry = cy + cos * e1y + sin * e2y, y = jy + ry;
    if (!arm && y - ey < b * Math.cos(100 / DEG)) {
      if (!diagnostic) continue;
      violations++;
    }
    const rx = cx + cos * e1x, x = jx + rx;
    if (collides(x, y, z) || collides((x + jx) / 2, (y + jy) / 2, (z + jz) / 2)
      || collides((x + ex) / 2, (y + ey) / 2, z / 2)) {
      if (!diagnostic) continue;
      violations++;
    }
    const theta = acos(-ry / a), alpha = Math.atan2(rx, -rz) * DEG;
    let level = 0;
    while (level < 3 && (phi > limits[level].bend || theta > thetaMax(alpha, limits[level]))) level++;
    if (level === 3 || MOBILITIES[level] > mobility) {
      if (!diagnostic) continue;
      violations++;
    }
    const mobNeed = MOBILITIES[level] ?? Infinity;
    const bend = phi / limits[1].bend, root = theta / thetaMax(alpha, limits[1]);
    const strain = Math.max(0, Math.min(1, 2 * Math.max(bend, root) - 1)) ** 2;
    const delta = prevPsi === undefined ? 0 : Math.abs(psi - prevPsi);
    // For planning, choose a solution at the lowest usable mobility first.
    // Prefer elbows below the reach line and open knees. Two independent
    // minimum-strain solutions can otherwise put both knees on the same side.
    const posture = arm ? 0.18 * (1 - sin) + 0.25 * (1 - cos)
      : 0.36 * (1 - cos) + 1.4 * Math.max(0, -rx / a);
    const cost = 20 * violations + strain + posture
      + (prevPsi === undefined ? 4 * level : 0.004 * Math.min(delta, 360 - delta));
    if (cost >= score && !display?.collect) continue;
    const candidate: Solution = { joint: { x, y, z }, psi, mobNeed, strain,
      strainJoint: bend > root ? (arm ? 'elbow' : 'knee') : (arm ? 'shoulder' : 'hip') };
    display?.collect?.push(candidate);
    if (cost >= score) continue;
    score = cost;
    best = candidate;
    // A support check needs only max(existing requirement, minimum feasible mobility).
    if (sufficientMobility !== undefined && mobNeed <= sufficientMobility) break;
  }
  return best;
}

export function solveLimb(d: BodyDims, limb: Limb, hip: Vec, hipZ: number, end: Vec,
  mobility = 1.2, prevPsi?: number, sufficientMobility?: number, display?: DisplayOptions) {
  const root = jointOf(limb, hip, d);
  const side = limb[0] === 'L' ? -1 : 1;
  const from = display?.collect?.length ?? 0;
  const sol = solveOffset(d, isHand(limb), hipZ, side * (end.x - root.x), end.y - root.y,
    mobility, prevPsi, sufficientMobility, display);
  if (!sol) return null;
  if (display?.collect) {
    for (let i = from; i < display.collect.length; i++) {
      const joint = display.collect[i].joint;
      joint.x = hip.x + side * joint.x;
      joint.y += hip.y;
    }
  } else {
    sol.joint.x = hip.x + side * sol.joint.x;
    sol.joint.y += hip.y;
  }
  return sol;
}
