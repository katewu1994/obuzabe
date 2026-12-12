'use client';

import { Undo2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { admin } from '@/lib/api';
import type { Attempt } from '@/lib/contracts';
import { sigLabel } from '@/lib/labels';
import { ROUTES } from '@/lib/wall';
import type { useStore } from '@/hooks/useStore';
import { ui } from './ui/Chrome';
import styles from './admin/Admin.module.css';

type Props = Pick<ReturnType<typeof useStore>, 'busy' | 'mutate'> & {
  attempts: Attempt[];
  onUndone: () => void;
};

export function AttemptHistory({ attempts, busy, mutate, onUndone }: Props) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  return attempts.length === 0 ? (
    <p className={styles.empty}>{t('demo.empty')}</p>
  ) : (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t('demo.colRoute')}</th>
            <th>{t('demo.colHeight')}</th>
            <th>{t('demo.colStep')}</th>
            <th>{t('demo.colMove')}</th>
            <th>{t('demo.colReason')}</th>
            <th>{t('demo.colTime')}</th>
            <th>{t('demo.colAction')}</th>
          </tr>
        </thead>
        <tbody>
          {[...attempts].reverse().map((a) => (
            <tr key={a.id}>
              <td>
                <span className={ui.dot} style={{ background: ROUTES[a.routeId].color }} /> {ROUTES[a.routeId].name[locale]}
              </td>
              <td className="mono">{a.heightCm} cm</td>
              <td className="mono">
                {String(a.step).padStart(2, '0')} · {a.holdId}
              </td>
              <td>{sigLabel(a.signature, t)}</td>
              <td>
                <span className={`${ui.badge} ${ui.badgeRed}`}>{t(`stuck.${a.reason}`)}</span>
              </td>
              <td className="mono">{new Date(a.at).toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
              <td>
                <button type="button" className={`${ui.btn} ${ui.btnGhost}`} disabled={busy}
                  onClick={async () => {
                    if (!window.confirm(t('stuck.confirmUndo', { step: a.step, hold: a.holdId, reason: t(`stuck.${a.reason}`) }))) return;
                    if (await mutate(() => admin.undoStuck(a.id))) onUndone();
                  }}>
                  <Undo2 size={15} /> {t('stuck.undo')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
