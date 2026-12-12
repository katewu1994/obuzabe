'use client';

import { useTranslations } from 'next-intl';
import { Pause, Play, Repeat, SkipBack, SkipForward } from 'lucide-react';
import { firstStep, playbackSteps } from '@/hooks/usePlayback';
import type { Beta } from '@/lib/types';
import styles from './Reader.module.css';

type Props = {
  beta: Beta;
  step: number;
  t: number;
  playing: boolean;
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (i: number) => void;
  loop?: { on: boolean; available: boolean; toggle: () => void };
  marker?: number | null;
  accent?: string;
};

/** Floating transport over the wall: step track coloured by limb, key / practice marks. */
export function PlaybackBar({ beta, step, t, playing, onToggle, onPrev, onNext, onSeek, loop, marker, accent = 'var(--lime)' }: Props) {
  const tr = useTranslations('playback');
  const first = firstStep(beta);
  const n = beta.steps.length;
  return (
    <div className={styles.transport}>
      <button type="button" className={styles.tBtn} onClick={onPrev} aria-label={tr('prev')} disabled={step <= first}>
        <SkipBack size={16} />
      </button>
      <button type="button" className={styles.playBtn} onClick={onToggle} aria-label={playing ? tr('pause') : tr('play')} style={{ background: accent }}>
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <button type="button" className={styles.tBtn} onClick={onNext} aria-label={tr('next')} disabled={step >= n - 1}>
        <SkipForward size={16} />
      </button>
      <div className={styles.track} role="group" aria-label={tr('track')}>
        {playbackSteps(beta).map((s) => {
          const i = s.index;
          const fill = i < step ? 1 : i === step ? t : 0;
          const limb = s.movingLimb;
          return (
            <button
              key={i}
              type="button"
              className={`${styles.seg} ${i === step ? styles.segOn : ''} ${s.isKey ? styles.segKey : ''}`}
              onClick={() => onSeek(i)}
              aria-current={i === step}
              aria-label={i === first ? tr('ground') : i <= 0 ? tr('entry', { n: i - first }) : tr('goto', { n: i })}
              data-limb={limb ?? 'start'}
            >
              <i style={{ transform: `scaleX(${fill})`, background: accent }} />
              {s.matches?.mode === 'practice' && <b className={styles.segPractice} />}
              {s.matches?.mode === 'avoid' && <b className={styles.segAvoid} />}
              {marker === i && <b className={styles.segMarker} />}
            </button>
          );
        })}
      </div>
      <span className={`mono ${styles.counter}`}>
        {step <= 0 ? <>{tr('setup')}<small> {step - first}/{-first}</small></> : <>
          {String(step).padStart(2, '0')}
          <small>/{String(n - 1).padStart(2, '0')}</small>
        </>}
      </span>
      {loop?.available && (
        <button type="button" className={`${styles.tBtn} ${loop.on ? styles.loopOn : ''}`} onClick={loop.toggle} aria-pressed={loop.on} title={tr('loop')}>
          <Repeat size={16} />
        </button>
      )}
    </div>
  );
}
