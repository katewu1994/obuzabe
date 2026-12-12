'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, CloudUpload, Eye, EyeOff, LoaderCircle, ScanLine, Sparkles } from 'lucide-react';
import { readPhotoMarkers } from '@/lib/api';
import type { PhotoPreview } from './photoPreview';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import { PhotoStage } from '@/components/wall/PhotoStage';
import { CandidateLines, CandidateList, useRouteCandidates } from './RouteCandidates';
import layout from './SetupFlow.module.css';
import styles from './MarkerReview.module.css';

type State = { status: 'idle' | 'reading' | 'error' } | Awaited<ReturnType<typeof readPhotoMarkers>>;
const colors = { tape: 'var(--lavender)', grade: 'var(--amber)', start: 'var(--lime)', finish: 'var(--coral)' };

export function MarkerReview({ photo, onBack, onSample }: {
  photo: PhotoPreview; onBack: () => void; onSample: () => void;
}) {
  const t = useTranslations('markers');
  const vision = useTranslations('vision');
  const setup = useTranslations('setup');
  const [src, setSrc] = useState('');
  const [state, setState] = useState<State>({ status: 'idle' });
  const [selected, setSelected] = useState<number | null>(null);
  const [showPins, setShowPins] = useState(true);
  const pending = useRef<AbortController | null>(null);
  const reading = state.status === 'reading';
  const wall = photo.serverOnly ? photo.wall : undefined;
  const markers = !photo.serverOnly && state.status === 'done' ? state.markers : [];

  useEffect(() => {
    const url = URL.createObjectURL(photo.image);
    setSrc(url);
    return () => { pending.current?.abort(); URL.revokeObjectURL(url); };
  }, [photo.image]);

  useEffect(() => {
    if (state.status !== 'limited') return;
    const timer = setTimeout(() => setState(state.seconds > 1
      ? { status: 'limited', seconds: state.seconds - 1 } : { status: 'idle' }), 1000);
    return () => clearTimeout(timer);
  }, [state]);

  async function recognize() {
    if (photo.serverOnly || !photo.provider || pending.current || (state.status !== 'idle' && state.status !== 'error')) return;
    const controller = new AbortController();
    pending.current = controller;
    setState({ status: 'reading' });
    try {
      const result = await readPhotoMarkers(photo.image, photo.provider, controller.signal);
      if (!controller.signal.aborted) setState(result);
    } catch {
      if (!controller.signal.aborted) setState({ status: 'error' });
    } finally { pending.current = null; }
  }

  // PhotoStage zoom controls operate in wall units. Use the same scale for every photo.
  const scale = 600 / Math.max(photo.width, photo.height);
  const w = photo.width * scale, h = photo.height * scale;
  const suggestions = useRouteCandidates(photo.candidates, photo.height, scale, () => setSelected(null));
  const pin = selected === null ? null : markers[selected];
  const frame = pin ? { x: pin.x * w - 130, y: pin.y * h - 100, w: 260, h: 200 }
    : suggestions.focus ?? { x: -10, y: -10, w: w + 20, h: h + 20 };
  function select(i: number) {
    suggestions.clear();
    setShowPins(true);
    setSelected(selected === i ? null : i);
  }

  return (
    <div className={`${layout.shell} ${layout.review}`}>
      <TopBar />
      <main className={layout.main}>
        <section className={layout.stageWrap}>
          <PhotoStage focus={frame} onFit={() => { setSelected(null); suggestions.clear(); }}
            ariaLabel={photo.serverOnly ? setup('step1') : t('preview')}>
            {src && <image href={src} width={w} height={h} />}
            {src && !photo.serverOnly && !pin && <CandidateLines view={suggestions} />}
            {src && showPins && wall && (
              <g fill="none" stroke="var(--lime)" strokeWidth={1.4} pointerEvents="none">
                {wall.holds.map(hold => (
                  <ellipse key={hold.id}
                    cx={(wall.originPx.x + hold.center.x * wall.pxPerCm) * scale}
                    cy={(wall.originPx.y - hold.center.y * wall.pxPerCm) * scale}
                    rx={Math.max(2, hold.w * wall.pxPerCm * scale / 2)}
                    ry={Math.max(2, hold.h * wall.pxPerCm * scale / 2)} />
                ))}
              </g>
            )}
            {showPins && markers.map((m, i) => {
              if (selected !== null && selected !== i) return null;
              const dx = m.x > 0.5 ? -16 : 16, dy = m.y < 0.5 ? 16 : -16;
              return (
                <g key={i} transform={`translate(${m.x * w} ${m.y * h})`} color={colors[m.kind]}
                  className={styles.pin} onClick={() => select(i)}>
                  <title>{t(m.kind)} · {m.label}</title>
                  <path d={`M0,0 L${dx},${dy}`} stroke="currentColor" strokeWidth={2} />
                  <circle r={3.5} stroke="currentColor" strokeWidth={2} fill="none" />
                  <circle cx={dx} cy={dy} r={10} fill="currentColor" stroke="var(--bg)" />
                  <text x={dx} y={dy + 3.5} textAnchor="middle" fontSize={10} fontWeight={900} fill="var(--bg)">{i + 1}</text>
                </g>
              );
            })}
          </PhotoStage>
          {(markers.length > 0 || !!wall?.holds.length) && (
            <button type="button" className={styles.toggle} onClick={() => setShowPins(!showPins)}>
              {showPins ? <EyeOff size={16} /> : <Eye size={16} />}
              {showPins ? t('hide') : t('show')}
            </button>
          )}
        </section>
        <aside className={layout.rail}>
          <button type="button" className={styles.back} onClick={onBack} disabled={reading}>
            <ArrowLeft size={16} /> {t('back')}
          </button>
          {photo.serverOnly ? (
            <section className={`${layout.step} ${layout.stepActive} ${styles.card}`} role="status">
              <div className={styles.heading}>
                <ScanLine size={20} />
                <h1>{wall ? setup('holds', { n: wall.holds.length }) : vision('notAnalyzed')}</h1>
              </div>
              {wall && <p>{vision('unregistered')}</p>}
            </section>
          ) : <CandidateList view={suggestions} />}
          {!photo.serverOnly && photo.provider && <section className={`${layout.step} ${layout.stepActive} ${styles.card}`} aria-busy={reading}>
            <div className={styles.heading}>
              <ScanLine size={20} />
              <h1>{t('title')}</h1>
              {markers.length > 0 && (
                <span role="status" className={`${ui.badge} ${ui.badgeLime}`}>{t('found', { count: markers.length })}</span>
              )}
            </div>
            <div role="status">
              {state.status === 'done' ? (
                markers.length === 0 && <p>{t('empty')}</p>
              ) : state.status === 'changed' ? (
                <p>{t('changed')}</p>
              ) : (
                <>
                  {state.status === 'idle' && <p>{t('consent')}</p>}
                  {state.status === 'limited' && <p className={styles.error}>{t('limited', { seconds: state.seconds })}</p>}
                  {state.status === 'error' && <p className={styles.error}>{t('failed')}</p>}
                  <button type="button" className={`${ui.btn} ${ui.btnLime} ${styles.send}`} onClick={recognize}
                    disabled={!src || reading || state.status === 'limited'}>
                    {reading ? <LoaderCircle className={styles.spinner} size={18} /> : <CloudUpload size={18} />}
                    {reading ? t('reading') : t('send')}
                  </button>
                </>
              )}
            </div>
          </section>}
          {markers.map((m, i) => (
            <button type="button" className={styles.item} key={i} aria-pressed={selected === i} onClick={() => select(i)}>
              <span className="mono" style={{ background: colors[m.kind] }}>{i + 1}</span>
              {t(m.kind)}
              <bdi>{m.label}</bdi>
            </button>
          ))}
          <button type="button" className={`${ui.btn} ${ui.btnGhost} ${styles.sample}`} onClick={onSample} disabled={reading}>
            <Sparkles size={16} /> {vision('useSample')}
          </button>
        </aside>
      </main>
      <FooterNote />
    </div>
  );
}
