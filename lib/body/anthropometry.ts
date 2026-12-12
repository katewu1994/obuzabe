import type { Limb, Vec } from '../types';

/** Spec 5.1 / 5.2 — segment lengths scale with height H (cm). */
export type BodyDims = {
  H: number;
  arm: number;
  leg: number;
  upperArm: number;
  foreArm: number;
  thigh: number;
  shank: number;
  shoulderW: number;
  hipW: number;
  torso: number;
  dS: number;
  dH: number;
  armMax: number;
  legMax: number;
};

export function bodyDims(H: number, ape = 1): BodyDims {
  const upperArm = 0.186 * H * ape;
  const foreArm = 0.254 * H * ape;
  const thigh = 0.245 * H;
  const shank = 0.285 * H;
  const arm = upperArm + foreArm;
  const leg = thigh + shank;
  const dS = 0.13 * H;
  const dH = 0.11 * H;
  return {
    H, arm, leg, upperArm, foreArm, thigh, shank,
    shoulderW: 0.259 * H,
    hipW: 0.18 * H,
    torso: 0.288 * H,
    dS, dH,
    armMax: 0.95 * Math.sqrt(arm * arm - dS * dS),
    legMax: 0.95 * Math.sqrt(leg * leg - dH * dH),
  };
}

/** Joint (shoulder or hip joint) position of a limb for a given hip centre. */
export function jointOf(limb: Limb, hip: Vec, d: BodyDims): Vec {
  switch (limb) {
    case 'LH': return { x: hip.x - d.shoulderW / 2, y: hip.y + d.torso };
    case 'RH': return { x: hip.x + d.shoulderW / 2, y: hip.y + d.torso };
    case 'LF': return { x: hip.x - d.hipW / 2, y: hip.y };
    case 'RF': return { x: hip.x + d.hipW / 2, y: hip.y };
  }
}

export const isHand = (l: Limb) => l === 'LH' || l === 'RH';
export const limbMax = (l: Limb, d: BodyDims) => (isHand(l) ? d.armMax : d.legMax);
