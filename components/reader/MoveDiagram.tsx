import { Climber } from '@/components/wall/Climber';
import { gradId, HoldArt } from '@/components/wall/WallArt';
import { frameAt } from '@/hooks/usePlayback';
import { isHand, type BodyDims } from '@/lib/body/anthropometry';
import { lerpVec } from '@/lib/body/ik';
import { MOVE_MS, SHIFT_MS } from '@/lib/body/motion';
import type { Beta, Limb, RouteFile, Step, Vec } from '@/lib/types';
import { sy, toSvg } from '@/lib/wall';
import styles from './MemoryCard.module.css';

type Props = { route: RouteFile; beta: Beta; dims: BodyDims; step: Step };

// Offset the direction cue from the limb without moving either contact.
function arrowControl(from: Vec, to: Vec, limb: Limb, height: number) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const bend = Math.min(0.18 * height, 0.55 * Math.hypot(dx, dy));
  const mid = lerpVec(from, to, 0.5);
  if (Math.abs(dy) >= Math.abs(dx)) mid.x += limb[0] === 'L' ? -bend : bend;
  else mid.y += isHand(limb) ? bend : -bend;
  return mid;
}

/** The last supported frame before lift-off, using the reader's wall and climber SVG defs. */
export function MoveDiagram({ route, beta, dims, step }: Props) {
  const limb = step.movingLimb;
  const hold = route.holds.find(h => h.id === step.to);
  if (!limb || !hold) return null;
  const frame = frameAt(route, beta, step.index, SHIFT_MS / MOVE_MS);
  if (!frame.target) return null;
  const from = toSvg(frame.ends[limb]);
  const to = toSvg(frame.target);
  const center = toSvg(hold.center);
  const radius = Math.max(hold.w, hold.h) * 0.6 + 4;
  const control = arrowControl(frame.ends[limb], frame.target, limb, dims.H);
  const curve = toSvg(control);
  const angle = Math.atan2(to.y - curve.y, to.x - curve.x) * 180 / Math.PI;
  const contacts = new Set(Object.values(step.before.holds));
  const holds = route.holds.filter(h => contacts.has(h.id) || h === hold);

  // Bound elbows and knees by the lengths of the upper segments from the rigid roots.
  const { hip } = frame;
  const span = Math.max(dims.shoulderW / 2 + dims.upperArm, dims.hipW / 2 + dims.thigh);
  const points = [...Object.values(frame.ends), frame.target, control,
    ...holds.flatMap(h => h.outline ?? [h.center])];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const pad = 0.08 * dims.H;
  const left = Math.min(hip.x - span, hold.center.x - radius, ...xs) - pad;
  const right = Math.max(hip.x + span, hold.center.x + radius, ...xs) + pad;
  const bottom = Math.min(hip.y - dims.thigh, hold.center.y - radius, ...ys) - pad;
  const top = Math.max(hip.y + dims.torso + dims.upperArm, hold.center.y + radius, ...ys) + pad;

  return (
    <svg className={styles.diagram} viewBox={`${left} ${sy(top)} ${right - left} ${top - bottom}`} aria-hidden>
      {holds.map(h => h.outline && (
        <HoldArt key={h.id} {...h} outline={h.outline} fill={gradId(route.color)} dim={h === hold ? 1 : 0.55} />
      ))}
      <Climber {...frame} d={dims} mobility={beta.metrics.mobNeed} moving={limb} target={null} />
      <circle cx={center.x} cy={center.y} r={radius} fill="none" stroke="#ff6b5e" strokeWidth={2} />
      <path d={`M${from.x} ${from.y} Q${curve.x} ${curve.y} ${to.x} ${to.y}`} fill="none"
        stroke="#ffd36e" strokeWidth={2.8} strokeDasharray="4 4" />
      <path transform={`translate(${to.x} ${to.y}) rotate(${angle})`} d="M0 0L-10 -5V5Z"
        fill="#ffd36e" stroke="#272831" strokeWidth={1} strokeLinejoin="round" />
      <circle cx={from.x} cy={from.y} r={5} fill="#ffd36e" stroke="#272831" strokeWidth={1.5} />
    </svg>
  );
}
