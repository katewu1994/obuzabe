import type { Beta, Step } from '../types';
import { EXTENSION_TARGET, STRAIN_LIMIT, SWING_LIMIT } from './stability';

/** Relative repeated effort, not a measurement of muscle exhaustion.
 * Keep separate histories so alternating supports differs from repeatedly
 * loading the same arm. Recovery is partial, even on a balanced stance. */
export function fatigue(moves: Step[], extensions: number[][]): Beta['metrics']['fatigue'] {
  const peak: [number, number] = [0, 0], carried = [0, 0], recovery: number[] = [];
  let cost = 0;
  for (const [i, move] of moves.entries()) {
    const swing = move.coordination?.barnDoor ?? 0;
    const supported = move.strain < STRAIN_LIMIT && swing < SWING_LIMIT
      && extensions[i].every(r => r >= EXTENSION_TARGET) && move.after.holds.LF !== move.after.holds.RF;
    let recovered = false;
    for (const hand of [0, 1] as const) {
      const free = move.movingLimb === (hand === 0 ? 'LH' : 'RH');
      const share = move.motion?.loads[hand] ?? (free ? 0 : move.movingLimb?.endsWith('F') ? .5 : 1);
      const bend = move.motion ? Math.max(0, (move.motion.angles[hand] - 80) / 60)
        : Math.max(0, (EXTENSION_TARGET - extensions[i][hand]) / .4, move.coordination?.lockOff ?? 0);
      const grip = move.supportGrips?.[hand] ?? 0;
      const load = share * (.15 + Math.min(1.5, grip) + bend + swing / 2);
      const rest = supported && load < .35;
      const previous = carried[hand];
      carried[hand] = previous * (free || rest ? .35 : .8) + load;
      peak[hand] = Math.max(peak[hand], carried[hand]);
      cost += previous * load;
      if (rest && carried[hand] < previous) recovered = true;
    }
    if (recovered) recovery.push(move.index);
  }
  // Charge only overlap with earlier effort. Per-move loads are already
  // priced in the graph. No discount can make a longer cycle profitable.
  return { cost: cost * .25, peak, recovery };
}
