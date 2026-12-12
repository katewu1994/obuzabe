import { expect, it, vi } from 'vitest';
import { projectBody } from '@/components/wall/projection';
import { motionFrame, poseEnds } from '@/hooks/usePlayback';
import { bodyDims, isHand, jointOf } from '@/lib/body/anthropometry';
import { distance } from '@/lib/body/feasibility';
import { solveLimb, type Solution } from '@/lib/body/limb';
import { MOVE_MS, SHIFT_MS, REACH_MS } from '@/lib/body/motion';
import { LIMBS, type Step, type Vec } from '@/lib/types';
import { ROUTES } from '@/lib/wall';

// A high right step on Coral where the two IK swivel solutions used to
// exchange places abruptly while the hands remained matched on C08.
const d = bodyDims(162);
const hipZ = 0.24 * d.H;
const step: Step = {
  index: 4, movingLimb: 'RF', from: 'C03', to: 'C07',
  before: { holds: { LH: 'C08', RH: 'C08', LF: 'C05', RF: 'C03' }, hip: { x: 298, y: 126 }, hipZ },
  load: { hip: { x: 293.14, y: 124.5825 }, hipZ },
  transitionHip: { x: 283, y: 175 }, transitionHipZ: hipZ,
  after: { holds: { LH: 'C08', RH: 'C08', LF: 'C05', RF: 'C07' }, hip: { x: 283, y: 175 }, hipZ },
  mobNeed: 1, strain: 0.8, strainJoint: 'elbow', hipOut: 1, reachRatio: 0.37, signature: null, isKey: true,
};

function sample(t: number, s = step) {
  const motion = { step: s, t, d, mobility: s.mobNeed, before: poseEnds(ROUTES.coral, s.before), after: poseEnds(ROUTES.coral, s.after) };
  const frame = { ...motionFrame(motion, t), d, mobility: s.mobNeed };
  return { frame, pose: projectBody({ ...frame, motion }) };
}

it('uses feasible 3D joints throughout a high step while preserving the rigid roots and wall anchors', () => {
  const count = Math.round(MOVE_MS * 60 / 1000);
  const previous: Partial<Record<typeof LIMBS[number], Vec>> = {};
  let peak = 0;
  for (let i = 0; i <= count; i++) {
    const { frame, pose } = sample(i / count);
    const { ends, joints, roots } = pose;
    expect(pose.invalid).toEqual([]);
    expect(ends).toEqual(frame.ends);
    for (const limb of LIMBS) {
      const arm = isHand(limb);
      const root = roots[limb], joint = joints[limb], end = ends[limb];
      expect(root).toEqual(jointOf(limb, frame.hip, d));
      const choices: Solution[] = [];
      solveLimb(d, limb, frame.hip, frame.hipZ, end, frame.mobility, undefined, undefined, { collect: choices });
      expect(choices.some(s => s.joint.x === joint.x && s.joint.y === joint.y && s.joint.z === joint.z)).toBe(true);
      expect(Math.hypot(root.x - joint.x, root.y - joint.y, (arm ? d.dS : frame.hipZ) - joint.z))
        .toBeCloseTo(arm ? d.upperArm : d.thigh, 6);
      expect(Math.hypot(end.x - joint.x, end.y - joint.y, joint.z)).toBeCloseTo(arm ? d.foreArm : d.shank, 6);
      if (previous[limb]) peak = Math.max(peak, distance(previous[limb], joint));
      previous[limb] = joint;
    }
  }
  expect(peak).toBeLessThan(10);
});

it('arrives at the same pose whether played or selected directly, including mid-step seeks', () => {
  for (const t of [0, 1]) {
    const { frame, pose } = sample(t);
    expect(pose).toEqual(projectBody(frame));
  }
  const target = sample(0.59);
  sample(0.85);
  expect(sample(0.59, structuredClone(step))).toEqual(target);
});

it('keeps the free hand solvable when the original swing passed too close to the shoulder', () => {
  const reach: Step = {
    ...step, index: 7, movingLimb: 'LH', from: 'C08', to: 'C09',
    before: { holds: { LH: 'C08', RH: 'C10', LF: 'C07', RF: 'C06' }, hip: { x: 309, y: 224 }, hipZ: d.dH },
    load: { hip: { x: 322.87, y: 229.1 }, hipZ: d.dH },
    transitionHip: { x: 317, y: 230 }, transitionHipZ: d.dH,
    after: { holds: { LH: 'C09', RH: 'C10', LF: 'C07', RF: 'C06' }, hip: { x: 291, y: 229 }, hipZ: d.dH },
  };
  for (let ms = SHIFT_MS; ms <= SHIFT_MS + REACH_MS; ms += 10) {
    const { frame, pose } = sample(ms / MOVE_MS, reach);
    expect(pose.invalid).toEqual([]);
    expect(frame.contacts.LH).toBe(ms === SHIFT_MS || ms === SHIFT_MS + REACH_MS);
    expect(solveLimb(d, 'LH', frame.hip, frame.hipZ, frame.ends.LH, frame.mobility)).not.toBeNull();
  }
});

it('flags an impossible planned anchor and warns in development', () => {
  vi.stubEnv('NODE_ENV', 'development');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const { frame } = sample(1);
    const impossible = { ...frame.ends, LH: { x: frame.hip.x, y: frame.hip.y + 2 * d.H } };
    expect(projectBody({ ...frame, ends: impossible }).invalid).toContain('LH');
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
    vi.unstubAllEnvs();
  }
});
