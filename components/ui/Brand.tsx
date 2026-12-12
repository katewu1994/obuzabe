import { Link } from '@/i18n/navigation';
import styles from './ui.module.css';

/** Wordmark: a hold with a dashed beta line running through it. */
export function Brand({ name, sub }: { name: string; sub?: string }) {
  return (
    <Link href="/" className={styles.brand} aria-label={name}>
      <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden>
        <rect width="40" height="40" rx="12" fill="#c8ef6b" />
        <path d="M11 27c-2.6-1.8-2.2-6.4.8-8.6 2.8-2 5.4-.4 7.4-2.6 2.4-2.6 7-3 8.8.2 1.9 3.3-.4 6.7-3.2 8.4-3.4 2-10.4 4.8-13.8 2.6Z" fill="#1b230d" />
        <circle cx="20.5" cy="21.5" r="1.6" fill="#c8ef6b" />
        <path d="M7 35 33 6" stroke="#1b230d" strokeWidth="1.8" strokeDasharray="2.2 2.6" strokeLinecap="round" opacity=".55" />
      </svg>
      <span className={styles.brandText}>
        <span className="display">{name}</span>
        {sub && <span className={`mono ${styles.brandSub}`}>{sub}</span>}
      </span>
    </Link>
  );
}
