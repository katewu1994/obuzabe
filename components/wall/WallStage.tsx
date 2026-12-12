import type { ReactNode } from 'react';
import { WALL_H, WALL_W } from '@/lib/wall';
import styles from './WallStage.module.css';

type Props = {
  children: ReactNode;
  playbackOverlay?: ReactNode;
  ariaLabel: string;
};

// Leave room for elbows and knees beyond the side panels, plus top labels and the mat.
const wallViewBox = `-36 -18 ${WALL_W + 72} ${WALL_H + 52}`;

export function WallStage({ children, playbackOverlay, ariaLabel }: Props) {
  return (
    <div className={styles.stage}>
      <svg
        className={playbackOverlay ? `${styles.svg} ${styles.playback}` : styles.svg}
        viewBox={wallViewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={ariaLabel}
      >
        {children}
      </svg>
      {playbackOverlay}
    </div>
  );
}
