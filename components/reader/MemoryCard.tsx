'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Brain, Dumbbell, Route as RouteIcon, X } from 'lucide-react';
import { parseSignature } from '@/lib/planner/signature';
import { sigLabel } from '@/lib/labels';
import type { BodyDims } from '@/lib/body/anthropometry';
import type { Beta, MemoryEntry, Step } from '@/lib/types';
import { isRouteId, ROUTES, type RouteId } from '@/lib/wall';
import { HoldGlyph } from '@/components/ui/Glyphs';
import { MoveDiagram } from './MoveDiagram';
import styles from './MemoryCard.module.css';

type MemoryCardProps = {
  routeId: RouteId;
  beta: Beta;
  dims: BodyDims;
  steps: Step[];
  entry: MemoryEntry;
  onChoose: (mode: 'avoid' | 'practice') => void;
  onSkip: () => void;
  saving?: boolean;
  error?: boolean;
};

export function MemoryCard({ routeId, beta, dims, steps, entry, onChoose, onSkip, saving = false, error = false }: MemoryCardProps) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(0);
  const step = steps[selected] ?? steps[0];
  const showComparison = steps.length > 1 || step.signature !== entry.signature;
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
      {steps.length > 1 && (
        <div className={styles.steps}>
          {steps.map((s, i) => (
            <button type="button" key={s.index} aria-pressed={s.index === step.index}
              onClick={() => setSelected(i)}>
              {t('compare.stepN', { n: s.index })}
            </button>
          ))}
        </div>
      )}
      {showComparison && step.signature && (
        <div id="mem-current" className={styles.current} aria-live="polite">
          {sigLabel(step.signature, t)}
        </div>
      )}
      <MoveDiagram route={ROUTES[routeId]} beta={beta} dims={dims} step={step} />
      <p id="mem-history" className={styles.history}>
        {t('memory.history', { route: pastRoutes, times: entry.times })}
        {entry.times === 1 && <> · {t('compare.stepN', { n: entry.lastStep })}</>}
      </p>
      <p id="mem-move" className={styles.move}>
        <HoldGlyph type={parseSignature(entry.signature).type} size={18} /> {t('common.quote', { text: sigLabel(entry.signature, t) })}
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
