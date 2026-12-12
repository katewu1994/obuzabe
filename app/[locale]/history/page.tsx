'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { useStore } from '@/hooks/useStore';
import { admin } from '@/lib/api';
import { AttemptHistory } from '@/components/AttemptHistory';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import styles from '@/components/admin/Admin.module.css';

export default function HistoryPage() {
  const t = useTranslations();
  const { state, busy, error, mutate } = useStore();
  const [notice, setNotice] = useState(0);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(0), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div className={styles.page}>
      <TopBar />
      <main className={styles.wrap}>
        <header className={styles.head}>
          <h1 className="display">{t('app.history')}</h1>
          <Link href="/" className={ui.pill}><ArrowLeft size={14} /> {t('app.home')}</Link>
        </header>
        <section className={styles.card} id="attempts">
          <h2>
            <History size={16} /> {t('demo.attempts')}
            {state && <span className={ui.badge}>{state.attempts.length}</span>}
          </h2>
          {error && (
            <div className={styles.row} role="alert">
              {t('common.requestError')}
              <button type="button" className={ui.pill} disabled={busy} onClick={() => void mutate(admin.snapshot)}>
                {t('common.retry')}
              </button>
            </div>
          )}
          {!state && !error && <p role="status">{t('common.loading')}</p>}
          {state && <AttemptHistory attempts={state.attempts} busy={busy} mutate={mutate} onUndone={() => setNotice(n => n + 1)} />}
        </section>
      </main>
      <FooterNote />
      {notice > 0 && <div className={styles.toast} role="status">{t('stuck.undone')}</div>}
    </div>
  );
}
