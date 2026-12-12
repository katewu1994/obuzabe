'use client';

import { Suspense, useState, type ReactNode } from 'react';
import { History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Brand } from './Brand';
import { LangSwitch } from './LangSwitch';
import styles from './ui.module.css';

export function TopBar({ children, showHistory = false }: { children?: ReactNode; showHistory?: boolean }) {
  const t = useTranslations('app');
  return (
    <header className={styles.topbar}>
      <Brand name={t('name')} />
      {children}
      <div className={styles.spacer} />
      {showHistory && (
        <Link href="/history" className={`${styles.pill} ${styles.history}`} aria-label={t('history')} title={t('history')}>
          <History size={16} aria-hidden /> <span>{t('history')}</span>
        </Link>
      )}
      <Suspense>
        <LangSwitch />
      </Suspense>
    </header>
  );
}

/** Fixed disclaimer line + attribution popover (spec 12.4, 4.0 licences). */
export function FooterNote() {
  const t = useTranslations('footer');
  const [open, setOpen] = useState(false);
  return (
    <footer className={styles.footer}>
      <span>
        <b>{t('estimate')}</b> {t('disclaimer')}
      </span>
      <span className={styles.spacer} />
      <button type="button" className={styles.footerBtn} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {t('credits')}
      </button>
      {open && (
        <div className={styles.credits} role="dialog" aria-label={t('credits')}>
          <strong>{t('credits')}</strong>
          <ul>
            <li>
              {t('creditPhoto')}{' '}
              <a href="https://commons.wikimedia.org/wiki/File:Bouldering_Wall_in_Nikkan_Arena_Tochigi.jpg" target="_blank" rel="noreferrer">Wikimedia Commons</a> ·{' '}
              <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>
            </li>
            <li>
              {t('creditDetector')}{' '}
              <a href="https://huggingface.co/jwlarocque/yolov8n-freeclimbs-detect-2" target="_blank" rel="noreferrer">FreeClimbs · AGPL-3.0</a>
            </li>
            <li>{t('creditShapes')}</li>
            <li>{t('creditStack')}</li>
          </ul>
        </div>
      )}
    </footer>
  );
}

export { styles as ui };
