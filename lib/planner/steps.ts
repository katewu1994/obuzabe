import { bodyDims, isHand } from '../body/anthropometry';
import { armExtension } from '../body/extension';
import { hipOut, PoseSearch, prepareMove, transferWeight } from '../body/feasibility';
import { makeMaps } from '../body/reachMap';
import type { Beta, Pose, RouteFile, Step } from '../types';
import { contactPoints, type StateGraph, type StateNode } from './stateGen';
import type { Edge } from './moveFeatures';
import type { CostCtx } from './cost';
import { demanding, stability } from './stability';
import { matchWeight } from './signature';
import { fatigue } from './fatigue';

export function toBeta(route: RouteFile, g: StateGraph, path: Edge[], startUid: string, total: number, ctx: CostCtx, betaId: string): Beta {
  const d = bodyDims(g.heightCm, g.ape);
  const poseOf = ({ h, hip, hipZ }: StateNode): Pose => {
    const LH = route.holds[h[0]].id, RH = route.holds[h[1]].id;
    const LF = typeof h[2] === 'number' ? route.holds[h[2]].id : h[2];
    const RF = typeof h[3] === 'number' ? route.holds[h[3]].id : h[3];
    return { holds: { LH, RH, LF, RF }, hip, hipZ };
  };
  const stationary = (node: StateNode, index: number): Step => ({
    index, movingLimb: null, from: null, to: null,
    before: poseOf(node), transitionHip: null, after: poseOf(node),
    transitionHipZ: null, strain: node.strain, strainJoint: node.strainJoint, mobNeed: node.mobNeed, hipOut: hipOut(d, node.hipZ),
    signature: null, reachRatio: Math.max(...node.ratios), isKey: false,
  });
  // Include intermediate footholds while both hands stay on START. Only
  // the first hand movement starts the numbered training sequence.
  const firstHand = path.findIndex(e => isHand(e.limb));
  if (firstHand < 0) throw new Error('A complete path must move a hand');
  let cur = g.states[startUid];
  const timeline = [stationary(cur, -firstHand)];
  path.forEach((e, i) => {
    const next = g.states[e.to];
    // Training badges and loops refer to numbered moves only.
    const avoidW = i < firstHand ? 0 : matchWeight(e.signature, ctx.avoid);
    const practiceW = i < firstHand ? 0 : matchWeight(e.signature, ctx.practice);
    const r = e.reachRatio / (ctx.personal.reachMult[e.reachKey] ?? 1);
    const contacts = contactPoints(route.holds, cur.h);
    const preparation = prepareMove(d, contacts, e.li, cur, { hip: e.tHip, hipZ: e.tHipZ }, e.mobNeed, ctx.personal.mobility);
    const previous = timeline[i];
    if (e.li >= 2 && previous.movingLimb && !isHand(previous.movingLimb)
      && previous.transitionHip && previous.transitionHipZ !== null) {
      const touch = { hip: previous.transitionHip, hipZ: previous.transitionHipZ };
      const transfer = transferWeight(d, contacts, touch, preparation.load, ctx.personal.mobility);
      if (transfer) {
        previous.after = { ...previous.after, ...transfer.rest };
        previous.mobNeed = Math.max(previous.mobNeed, transfer.mobNeed);
        preparation.mobNeed = Math.max(preparation.mobNeed, transfer.mobNeed);
      }
    }
    timeline.push({
      index: i + 1 - firstHand,
      movingLimb: e.limb,
      from: e.fromHold === null ? null : route.holds[e.fromHold].id,
      to: route.holds[e.toHold].id,
      before: previous.after,
      ...preparation,
      transitionHip: e.tHip, transitionHipZ: e.tHipZ,
      strain: e.strain, strainJoint: e.strainJoint, hipOut: e.hipOut,
      after: poseOf(next),
      signature: e.signature,
      reachRatio: r,
      matches: avoidW > 0 ? { mode: 'avoid', weight: avoidW } : practiceW > 0 ? { mode: 'practice', weight: practiceW } : undefined,
      isKey: false,
      coordination: { barnDoor: e.barnDoor, lockOff: e.lockOff, stanceWidth: e.stanceWidth },
    });
    cur = next;
  });
  const search = new PoseSearch(d, makeMaps(g.ape));
  // Require a common ready pose at step zero, regardless of which foot
  // lands last. Check the incoming paths, not just this particular mount.
  const approaches = Object.values(g.edges).flatMap(edges => edges
    .filter(e => e.to === path[firstHand].from && e.li >= 2 && e.mobNeed <= ctx.personal.mobility)
    .map(e => ({ hip: e.tHip, hipZ: e.tHipZ })));
  const ready = stationary(g.states[path[firstHand].from], 0);
  for (let i = firstHand; i < timeline.length; i++) {
    const step = timeline[i], next = timeline[i + 1];
    if (!step.transitionHip || !step.transitionHipZ) continue;
    const pts = contactPoints(route.holds, g.states[path[i - 1].to].h);
    const touch = { hip: step.transitionHip, hipZ: step.transitionHipZ };
    const rest = search.settle(pts, touch, step.after, next?.load, ctx.personal.mobility,
      step.movingLimb?.[1] === 'F' && next?.movingLimb?.[1] === 'F', i === firstHand ? approaches : []);
    if (!rest) continue;
    if (i === firstHand) {
      ready.strain = rest.strain;
      ready.strainJoint = rest.strainJoint;
      ready.reachRatio = Math.max(...rest.ratios);
    }
    step.after = { ...step.after, hip: rest.hip, hipZ: rest.hipZ };
    step.mobNeed = Math.max(step.mobNeed, rest.mobNeed);
    if (next) {
      next.before = step.after;
      next.mobNeed = Math.max(next.mobNeed, rest.mobNeed);
    }
    if (rest.strain > step.strain) {
      step.strain = rest.strain;
      step.strainJoint = rest.strainJoint;
    }
  }
  const entry = timeline.slice(0, firstHand + 1);
  const moves = timeline.slice(firstHand + 1);
  ready.before = ready.after = entry.at(-1)!.after;
  ready.mobNeed = entry.at(-1)!.mobNeed;
  ready.hipOut = hipOut(d, ready.after.hipZ);
  const steps = [ready, ...moves];
  // Keep progress cues tied to physical demands, independent of practice
  // discounts, avoidance penalties and alternative-path generation.
  const demands = path.map((edge, i) => ({ step: timeline[i + 1], ...stability(edge, ctx.personal) }));
  demands.forEach(({ step, supports }, i) => {
    const { li } = path[i];
    step.supportGrips = [li === 0 ? 0 : supports[0], li === 1 ? 0 : supports.at(-1)!];
  });
  const effort = fatigue(timeline.slice(1), armExtension(route, d, timeline.slice(1)).ratios);
  const demandingMoves = demands.filter(d => demanding(d, d.step.strain))
    .map(d => d.step.index);
  demands.sort((a, b) => b.band - a.band || b.peak - a.peak || b.exposure - a.exposure);
  const hardest = demands[0];
  for (const { step } of demands.filter(x => x.step.index > 0).slice(0, 3)) step.isKey = true;
  let streak = 0, best = 0;
  for (const st of moves) {
    streak = st.movingLimb && isHand(st.movingLimb) ? streak + 1 : 0;
    best = Math.max(best, streak);
  }
  return {
    betaId,
    stable: ctx.stable,
    routeId: route.id,
    heightCm: g.heightCm,
    ape: g.ape,
    entry,
    steps,
    totalCost: total + effort.cost,
    handSequence: path.flatMap((e) => (e.handKey ? [e.handKey] : [])),
    metrics: {
      crux: { index: hardest.step.index, factor: hardest.factor },
      peakBand: hardest.band,
      warningCount: demands.reduce((sum, d) => sum + d.warnings, 0),
      demandingMoves,
      fatigue: effort,
      steps: moves.length,
      maxReach: Math.max(0, ...timeline.slice(1).map(s => s.reachRatio)),
      maxStrain: Math.max(...timeline.map(s => s.strain)),
      armExtension: armExtension(route, d, steps).median,
      mobNeed: Math.max(...timeline.map(s => s.mobNeed)),
      matches: path.slice(firstHand).filter(e => e.isMatch).length,
      avoidHits: moves.filter((s) => s.matches?.mode === 'avoid').map((s) => s.index),
      practiceHits: moves.filter((s) => s.matches?.mode === 'practice').map((s) => s.index),
      handStreak: best,
      barnDoorSteps: moves.filter((s) => (s.coordination?.barnDoor ?? 0) >= 0.6).map((s) => s.index),
      lockOffSteps: moves.filter((s) => (s.coordination?.lockOff ?? 0) >= 0.3).map((s) => s.index),
    },
    engine: 'ts',
    policy: 'local',
  };
}

/** First step index where the move sequences of two betas differ (spec 12.3 compare). */
export function firstDivergence(a: Beta, b: Beta): number | null {
  const n = Math.max(a.steps.length, b.steps.length);
  for (let i = 1; i < n; i++) {
    const x = a.steps[i], y = b.steps[i];
    if (!x || !y) return i;
    if (x.movingLimb !== y.movingLimb || x.to !== y.to) return i;
  }
  return null;
}
