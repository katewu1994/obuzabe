import type { Hold, Step } from './types';
import { holdType, parseSignature } from './planner/signature';

type T = (key: string, values?: Record<string, string | number>) => string;

/** sigLabel(signature, t) — e.g. 「左手を左上へ遠く、カチへ」 / "Left hand, far up-left, to a crimp" (spec 12.4). */
export function sigLabel(sig: string, t: T): string {
  const p = parseSignature(sig);
  return t('sig.template', {
    limb: t(`limb.${p.limb}`),
    dir: t(`dir.${p.dir}`),
    far: p.bucket === '0.85+' ? t('sig.far') : p.bucket === '<0.7' ? t('sig.near') : '',
    type: t(`holdType.${p.type}`),
  });
}

/** Identify the exact foothold during entry, then show grip cues on the wall. */
export function moveShort(step: Step, hold: Hold, t: T): string {
  const type = step.index <= 0 ? hold.id : t(`holdType.${holdType(hold)}`);
  return t('sig.short', { limb: t(`limb.${step.movingLimb}`), type });
}
