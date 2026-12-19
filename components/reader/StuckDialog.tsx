'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { sigLabel } from '@/lib/labels';
import type { StuckReason } from '@/lib/types';
import styles from './Reader.module.css';

/** Keep the existing shortcuts when adding a footwork report. */
export function StuckDialog({ step, signature, onPick, onClose }: { step: number; signature: string; onPick: (r: StuckReason) => void; onClose: () => void }) {
  const t = useTranslations();
  const ref = useRef<HTMLDialogElement>(null);
  const reasons = ['reach', 'grip', 'fear', 'footwork'] as const;
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function pick(reason: StuckReason) {
    ref.current?.close();
    onPick(reason);
  }

  return (
    <dialog ref={ref} className={styles.sheet} aria-labelledby="stuck-title" closedby="any"
      onClose={e => { if (!e.currentTarget.open) onClose(); }}
      onKeyDown={e => {
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-4]$/.test(e.key)) pick(reasons[Number(e.key) - 1]);
      }}>
      <form method="dialog">
        <button type="submit" autoFocus className={styles.sheetClose} aria-label={t('common.close')}>
          <X size={18} />
        </button>
      </form>
      <div>
        <span className={`mono ${styles.sheetKicker}`}>STEP {String(step).padStart(2, '0')}</span>
        <h1 id="stuck-title" className={styles.sheetTitle}>{t('stuck.title')}</h1>
        <p className={styles.sheetSub}>{t('common.quote', { text: sigLabel(signature, t) })}</p>
        <div className={styles.reasonGrid}>
          {reasons.map((r, i) => (
            <button key={r} type="button" className={styles.reason} onClick={() => pick(r)}>
              <ReasonArt kind={r} />
              <strong>{t(`stuck.${r}`)}</strong>
              <small>{t(`stuck.${r}Sub`)}</small>
              <kbd className="mono">{i + 1}</kbd>
            </button>
          ))}
        </div>
        <Link className={styles.historyLink} href="/history">{t('stuck.history')}</Link>
      </div>
    </dialog>
  );
}

function ReasonArt({ kind }: { kind: StuckReason }) {
  if (kind === 'footwork')
    return (
      <svg viewBox="0 0 80 60" width="80" height="60" aria-hidden>
        <path d="M25 9 21 30 46 36" stroke="#b8b3ec" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <path d="M16 27q5-3 10 0l10 3 14 1q9 0 10 7-8 6-25 3l-19-4Z" fill="#d7d3ff" />
        <ellipse cx="55" cy="49" rx="12" ry="5" fill="#f08a5d" />
        <path d="M56 22h12m-4-4 4 4-4 4" stroke="#ff6b5e" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      </svg>
    );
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
