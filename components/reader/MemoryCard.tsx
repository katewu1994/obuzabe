'use client';

import { useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Brain, Dumbbell, Route as RouteIcon, X } from 'lucide-react';
import { parseSignature, DIR8 } from '@/lib/planner/signature';
import { sigLabel } from '@/lib/labels';
import type { MemoryEntry } from '@/lib/types';
import { isRouteId, ROUTES, type RouteId } from '@/lib/wall';
import { HoldGlyph } from '@/components/ui/Glyphs';
import styles from './MemoryCard.module.css';

type MemoryCardProps = {
  routeId: RouteId;
  steps: { index: number; signature: string }[];
  entry: MemoryEntry;
  onChoose: (mode: 'avoid' | 'practice') => void;
  onSkip: () => void;
  saving?: boolean;
  error?: boolean;
};

export function MemoryCard({ routeId, steps, entry, onChoose, onSkip, saving = false, error = false }: MemoryCardProps) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const dialog = useRef<HTMLDialogElement>(null);
  const p = parseSignature(steps[0].signature);
  const showComparison = steps.some(s => s.signature !== entry.signature);
  const pastRoutes = entry.routes.map((r) => isRouteId(r) ? ROUTES[r].name[locale] : r).join(' · ');

  useEffect(() => {
    const card = dialog.current!;
    card.showModal();
    return () => card.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.card}
      role="dialog"
      aria-labelledby="mem-kicker mem-title"
      aria-describedby={showComparison ? 'mem-current mem-history mem-move' : 'mem-history mem-move'}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onSkip();
      }}
    >
      <button type="button" className={styles.close} onClick={onSkip} disabled={saving} aria-label={t('common.close')}>
        <X size={18} />
      </button>
      <div id="mem-kicker" className={styles.kicker}>
        <Brain size={15} /> {t('memory.kicker', { count: steps.length })}
      </div>
      <h2 id="mem-title" className={styles.title}>
        {t('memory.title', { route: ROUTES[routeId].name[locale], count: steps.length,
          steps: steps.map(s => s.index).join(locale === 'ja' ? '、' : ', ') })}
      </h2>
      {showComparison && (
        <div id="mem-current" className={styles.current}>
          {steps.map(s => (
            <div key={s.index}>
              {steps.length > 1 && <b>{s.index} · </b>}{sigLabel(s.signature, t)}
            </div>
          ))}
        </div>
      )}
      <MoveDiagram limb={p.limb} dirIdx={DIR8.indexOf(p.dir)} far={p.bucket === '0.85+'} />
      <p id="mem-history" className={styles.history}>
        {t('memory.history', { route: pastRoutes, times: entry.times })}
        {entry.times === 1 && <> · {t('compare.stepN', { n: entry.lastStep })}</>}
      </p>
      <p id="mem-move" className={styles.move}>
        <HoldGlyph type={p.type} size={18} /> {t('common.quote', { text: sigLabel(entry.signature, t) })}
      </p>
      <div className={styles.reasons}>
        {entry.reasons.map((r) => (
          <span key={r}>{t(`stuck.${r}`)}</span>
        ))}
      </div>
      <p className={styles.q} role="status">{saving ? t('memory.saving') : t('memory.question')}</p>
      {error && !saving && <p className={styles.error} role="alert">{t('common.requestError')}</p>}
      <div className={styles.choices} aria-busy={saving}>
        <button type="button" className={styles.avoid} disabled={saving} onClick={() => onChoose('avoid')}>
          <RouteIcon size={22} />
          <strong>{t('memory.avoid')}</strong>
          <small>{t('memory.avoidSub')}</small>
        </button>
        <button type="button" className={styles.practice} disabled={saving} onClick={() => onChoose('practice')}>
          <Dumbbell size={22} />
          <strong>{t('memory.practice')}</strong>
          <small>{t('memory.practiceSub')}</small>
        </button>
      </div>
      <button type="button" className={styles.skip} onClick={onSkip} disabled={saving}>
        {t('memory.skip')}
      </button>
    </dialog>
  );
}

/** A miniature: a limb reaching toward a hold, with the stuck direction. */
function MoveDiagram({ limb, dirIdx, far }: { limb: string; dirIdx: number; far: boolean }) {
  const a = (dirIdx * 45 * Math.PI) / 180;
  const hand = limb.endsWith('H');
  const left = limb.startsWith('L');
  const o = { x: left ? 92 : 128, y: hand ? 58 : 98 };
  const len = far ? 52 : 34;
  const tx = o.x + Math.cos(a) * len, ty = o.y - Math.sin(a) * len;
  const top = Math.min(0, ty - 22);
  const bottom = Math.max(130, ty + 22);
  return (
    <svg className={styles.diagram} viewBox={`0 ${top} 220 ${bottom - top}`} aria-hidden>
      <defs>
        <radialGradient id="mem-hold" cx=".35" cy=".3" r=".9">
          <stop offset="0" stopColor="#ffd0b9" />
          <stop offset=".55" stopColor="#f08a5d" />
          <stop offset="1" stopColor="#9c4f2f" />
        </radialGradient>
      </defs>
      <g opacity=".35" stroke="#f4f1e8" strokeWidth="1" fill="none">
        {[30, 70, 110].map((y) => <line key={y} x1="10" x2="210" y1={y} y2={y} strokeDasharray="1 7" />)}
      </g>
      {/* body */}
      <circle cx="110" cy="38" r="9" fill="#2e2430" />
      <path d="M96 52h28l-4 34h-20z" fill="#c8ef6b" />
      <path d={`M96 54 ${o.x} ${hand ? o.y : 90}`} stroke="#b8b3ec" strokeWidth="6" strokeLinecap="round" opacity={hand && left ? 0 : 1} />
      <path d={`M124 54 ${hand && !left ? o.x : 128} ${hand && !left ? o.y : 70}`} stroke="#b8b3ec" strokeWidth="6" strokeLinecap="round" opacity={hand && !left ? 0 : 1} />
      <path d={`M102 86 ${left && !hand ? o.x : 98} ${left && !hand ? o.y : 112}`} stroke="#9d98d6" strokeWidth="7" strokeLinecap="round" />
      <path d={`M118 86 ${!left && !hand ? o.x : 122} ${!left && !hand ? o.y : 112}`} stroke="#9d98d6" strokeWidth="7" strokeLinecap="round" />
      {hand && <path d={`M${left ? 96 : 124} 54 ${o.x} ${o.y}`} stroke="#ffd36e" strokeWidth="6" strokeLinecap="round" />}
      {/* reach */}
      <path d={`M${o.x} ${o.y} L${tx} ${ty}`} stroke="#ff6b5e" strokeWidth="2.4" strokeDasharray="4 4" strokeLinecap="round" />
      <ellipse cx={tx} cy={ty} rx="13" ry="8" fill="url(#mem-hold)" transform={`rotate(-12 ${tx} ${ty})`} />
      <circle cx={tx} cy={ty} r="18" fill="none" stroke="#ff6b5e" strokeWidth="1.6" className="breathe" />
      <circle cx={o.x} cy={o.y} r="5" fill="#ffd36e" />
    </svg>
  );
}
