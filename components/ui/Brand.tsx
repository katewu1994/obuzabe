import Image from 'next/image';
import { Link } from '@/i18n/navigation';
import styles from './ui.module.css';

export function Brand({ name }: { name: string }) {
  return (
    <Link href="/" className={styles.brand} aria-label={name}>
      <Image src="/obuzabe.svg" width={136} height={40} alt="" unoptimized loading="eager" />
    </Link>
  );
}
