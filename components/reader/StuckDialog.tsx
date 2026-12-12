'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { sigLabel } from '@/lib/labels';
import type { StuckReason } from '@/lib/types';
import styles from './Reader.module.css';

/** Spec 10.1 step 1: three big pictogram choices. */
export function StuckDialog({ step, signature, onPick, onClose }: { step: number; signature: string; onPick: (r: StuckReason) => void; onClose: () => void }) {
  const t = useTranslations();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '1') onPick('reach');
      if (e.key === '2') onPick('grip');
      if (e.key === '3') onPick('fear');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPick]);

  return (
    <div className={styles.scrim} role="dialog" aria-modal aria-labelledby="stuck-title" onClick={onClose}>
      <div className={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <button type="button" className={styles.sheetClose} onClick={onClose} aria-label={t('common.close')}>
          <X size={18} />
        </button>
        <span className={`mono ${styles.sheetKicker}`}>STEP {String(step).padStart(2, '0')}</span>
        <h2 id="stuck-title" className={styles.sheetTitle}>{t('stuck.title')}</h2>
        <p className={styles.sheetSub}>{t('common.quote', { text: sigLabel(signature, t) })}</p>
        <div className={styles.reasonGrid}>
          {(['reach', 'grip', 'fear'] as const).map((r, i) => (
            <button key={r} type="button" className={styles.reason} onClick={() => onPick(r)}>
              <ReasonArt kind={r} />
              <strong>{t(`stuck.${r}`)}</strong>
              <small>{t(`stuck.${r}Sub`)}</small>
              <kbd className="mono">{i + 1}</kbd>
            </button>
          ))}
        </div>
        <Link className={styles.historyLink} href="/history">{t('stuck.history')}</Link>
      </div>
    </div>
  );
}

function ReasonArt({ kind }: { kind: StuckReason }) {
  if (kind === 'reach')
    return (
      <svg viewBox="0 0 80 60" width="80" height="60" aria-hidden>
        <ellipse cx="60" cy="14" rx="11" ry="7" fill="#f08a5d" />
        <path d="M18 52 30 34 40 24" stroke="#b8b3ec" strokeWidth="6" strokeLinecap="round" fill="none" />
        <circle cx="41" cy="23" r="4.5" fill="#d7d3ff" />
        <path d="M46 20 53 16" stroke="#ff6b5e" strokeWidth="2.2" strokeDasharray="2.5 3" strokeLinecap="round" />
      </svg>
    );
  if (kind === 'grip')
    return (
      <svg viewBox="0 0 80 60" width="80" height="60" aria-hidden>
        <path d="M14 30c4-10 14-14 26-14s22 4 26 14c-6 3-15 4-26 4S20 33 14 30Z" fill="#f08a5d" />
        <path d="M28 40c2 6 6 9 12 9s10-3 12-9" stroke="#d7d3ff" strokeWidth="5" strokeLinecap="round" fill="none" />
        <path d="M30 34v-4M40 35v-5M50 34v-4" stroke="#ff6b5e" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  return (
    <svg viewBox="0 0 80 60" width="80" height="60" aria-hidden>
      <path d="M40 50S16 37 16 22c0-7 5-12 11.5-12 5 0 9.5 3 12.5 7 3-4 7.5-7 12.5-7C59 10 64 15 64 22c0 15-24 28-24 28Z" fill="#ff6b5e" opacity=".9" />
      <path d="M22 26h8l4-7 5 15 4-9h15" stroke="#1b1b20" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
