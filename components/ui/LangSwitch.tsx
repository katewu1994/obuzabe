'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { usePathname, useRouter } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import styles from './ui.module.css';

export function LangSwitch() {
  const locale = useLocale();
  const t = useTranslations('lang');
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <div className={styles.lang} role="group" aria-label={t('label')}>
      {routing.locales.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={l === locale}
          className={l === locale ? styles.langOn : ''}
          onClick={() => {
            const q = search.toString();
            router.replace(q ? `${pathname}?${q}` : pathname, { locale: l, scroll: false });
          }}
        >
          {t(l)}
        </button>
      ))}
    </div>
  );
}
