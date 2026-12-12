'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowLeftRight, GitFork, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { Link, useRouter } from '@/i18n/navigation';
import { planCompare, type CompareResult } from '@/lib/api';
import { MOVE_MS as MOVE } from '@/lib/body/motion';
import { bodyDims } from '@/lib/body/anthropometry';
import { moveShort } from '@/lib/labels';
import { comparisonClock } from '@/lib/planner/compare';
import type { Beta } from '@/lib/types';
import { ROUTES, ROUTE_IDS, type RouteId } from '@/lib/wall';
import { adjacentFootsteps, firstStep, frameAt, playbackStep } from '@/hooks/usePlayback';
import { WallStage } from '@/components/wall/WallStage';
import { WallScene } from '@/components/wall/WallScene';
import { LOOK_CORAL, LOOK_LIME, type ClimberLook } from '@/components/wall/Climber';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import { GlyphDefs } from '@/components/ui/Glyphs';
import styles from './Compare.module.css';

type Side = { key: 'a' | 'b'; height: number; beta: Beta | null; look: ClimberLook; accent: string };

export function CompareView({ routeId }: { routeId: RouteId }) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const router = useRouter();
  const search = useSearchParams();
  const route = ROUTES[routeId];
  const h1 = clampInt(search.get('h1'), 140, 200, 162);
  const h2 = clampInt(search.get('h2'), 140, 200, 180);
  const ape = Math.round(100 * clampNum(search.get('ape'), 0.9, 1.1, 1)) / 100;

  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<CompareResult | null>(null);
  const matches = (beta: Beta | null, height: number) => !beta
    || (beta.routeId === routeId && beta.heightCm === height && (beta.ape ?? 1) === ape);
  const res = result && matches(result.a, h1) && matches(result.b, h2) ? result : null;
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setFailed(false);
    void planCompare(routeId, h1, h2, ape, controller.signal)
      .then(r => { if (!controller.signal.aborted) setResult(r); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [routeId, h1, h2, ape]);

  const sides: Side[] = [
    { key: 'a', height: h1, beta: res?.a ?? null, look: LOOK_LIME, accent: LOOK_LIME.shirt },
    { key: 'b', height: h2, beta: res?.b ?? null, look: LOOK_CORAL, accent: LOOK_CORAL.shirt },
  ];
  const split = res?.split ?? null;
  const first = Math.min(...sides.map(s => firstStep(s.beta)));
  const shared = res?.shared ?? null;
  const clock = useMemo(() => comparisonClock(res?.a ?? null, res?.b ?? null, shared), [res, shared]);
  const { total, marker } = clock;

  // The common clock waits at a shared stance when the two paths differ in length.
  const [step, setStep] = useState(0);
  const [k, setK] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [atSplit, setAtSplit] = useState(false);
  const paused = useRef<number | null>(null);
  const raf = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    cancelAnimationFrame(raf.current);
    if (timer.current) clearTimeout(timer.current);
  };

  const animateTo = useCallback((i: number) => {
    stop();
    setStep(i);
    setK(0);
    const t0 = performance.now();
    const tick = (now: number) => {
      const v = Math.min(1, (now - t0) / MOVE);
      setK(v);
      if (v < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, []);

  const seek = useCallback((i: number) => {
    stop();
    paused.current = null;
    setStep(Math.max(first, Math.min(total - 1, i)));
    setK(1);
    setAtSplit(false);
  }, [first, total]);

  // fresh result → rewind and play
  useEffect(() => {
    stop();
    setStep(first);
    setK(1);
    setAtSplit(false);
    paused.current = null;
    setPlaying(!!(res?.a || res?.b));
  }, [res, first]);

  useEffect(() => () => stop(), []);

  useEffect(() => {
    if (!playing || k < 1 || total === 0) return;
    if ((step + 1 === split || step + 1 === marker) && paused.current !== step + 1) {
      paused.current = step + 1;
      setPlaying(false);
      setAtSplit(true);
      return;
    }
    if (step >= total - 1) {
      setPlaying(false);
      return;
    }
    const linked = (['a', 'b'] as const).some(side => {
      const { index, waiting } = clock.position(side, step);
      return !waiting && !clock.position(side, step + 1).waiting && adjacentFootsteps(res?.[side] ?? null, index);
    });
    timer.current = setTimeout(() => animateTo(step + 1), step === first ? 950 : linked ? 180 : 700);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [playing, k, step, first, total, split, marker, clock, animateTo, res]);

  const jump = () => {
    if (marker === null) return;
    seek(marker - 1);
    paused.current = marker;
    setPlaying(false);
    setAtSplit(true);
  };

  const resume = () => {
    setAtSplit(false);
    if (step >= total - 1) {
      seek(first);
    }
    setPlaying(true);
  };
  const toggle = () => (playing ? setPlaying(false) : resume());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setAtSplit(false);
        if (step < total - 1) animateTo(step + 1);
      } else if (e.key === 'ArrowLeft') seek(step - 1);
      else if (e.key === ' ') {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const aligned = marker !== null && (step === marker - 1 || step === marker);
  const flagged = aligned || split !== null && (step === split - 1 || step === split);
  const back = `/route/${routeId}?h=${h1}&ape=${ape.toFixed(2)}`;

  return (
    <div className={styles.shell}>
      <GlyphDefs />
      <TopBar>
        <Link href={back} className={ui.pill} aria-label={t('compare.back')}>
          <ArrowLeft size={14} /> <span className={styles.hideNarrow}>{t('compare.back')}</span>
        </Link>
        <span className={`${ui.pill} ${ui.pillStrong}`}>
          <span className={ui.dot} style={{ background: route.color }} />
          {route.name[locale]}
        </span>
        <nav className={styles.routeSwitch} aria-label={t('reader.routes')}>
          {ROUTE_IDS.filter((id) => id !== routeId).map((id) => (
            <Link key={id} href={`/route/${id}/compare?h1=${h1}&h2=${h2}&ape=${ape.toFixed(2)}`} className={ui.pill}>
              <span className={ui.dot} style={{ background: ROUTES[id].color }} />
              {ROUTES[id].name[locale]}
            </Link>
          ))}
        </nav>
      </TopBar>

      <main className={styles.main}>
        {sides.map((s) => {
          const beta = s.beta;
          const { index: i, waiting } = clock.position(s.key, step);
          const frame = beta ? frameAt(route, beta, i, waiting ? 1 : k) : null;
          const st = beta && playbackStep(beta, i);
          const hold = st?.to ? route.holds.find((h) => h.id === st.to) : null;
          const nextIndex = aligned && shared ? shared[s.key] : split;
          const next = beta && nextIndex !== null ? beta.steps[nextIndex] : null;
          return (
            <section key={s.key} className={styles.col} style={{ ['--acc' as string]: s.accent }}>
              <WallStage
                ariaLabel={t('stage.wallLabel')}
                playbackOverlay={
                  <div className={styles.hud}>
                    <span className={styles.hudDot} />
                    <span className={`display ${styles.hudH}`}>{s.height}</span>
                    <small>cm</small>
                    {beta && (
                      <span className={styles.hudMeta}>
                        {atSplit && next?.movingLimb ? <>
                          <b>{t('compare.stepN', { n: next.index })}</b>
                          <span>{t('compare.next', { limb: t(`limb.${next.movingLimb}`), hold: next.to ?? '' })}</span>
                          <span>{t('compare.extension', { r: next.reachRatio.toFixed(2) })}</span>
                        </> : <>
                          <b className="mono">{t('compare.moves', { n: beta.steps.length - 1 })}</b>
                          <span className="mono">{t('compare.reach', { r: beta.metrics.maxReach.toFixed(2) })}</span>
                        </>}
                      </span>
                    )}
                    {res && !beta && <span className={styles.hudWarn}>{t('reader.unreachable', { h: s.height })}</span>}
                  </div>
                }
              >
                <WallScene
                  route={route}
                  routeColors={ROUTE_IDS.map((r) => ROUTES[r].color)}
                  beta={beta}
                  step={i}
                  frame={frame}
                  dims={bodyDims(s.height, ape)}
                  look={s.look}
                  chip={st?.movingLimb && hold ? { text: moveShort(st, hold, t), accent: s.accent } : null}
                  flagHolds={flagged && next?.to ? [next.to] : []}
                />
              </WallStage>
            </section>
          );
        })}

        <div className={styles.divider} aria-hidden>
          <span />
        </div>

        <button type="button" className={styles.swap} onClick={() => router.replace(`/route/${routeId}/compare?h1=${h2}&h2=${h1}&ape=${ape.toFixed(2)}`, { scroll: false })} title={t('compare.swap')} aria-label={t('compare.swap')}>
          <ArrowLeftRight size={16} />
        </button>

        {failed && <div className={styles.loading} role="alert">{t('common.requestError')}</div>}
        {!res && !failed && (
          <div className={styles.loading}>
            <span className={styles.loadBar} />
            {t('compare.loading')}
          </div>
        )}

        {atSplit && split !== null && (
          <div className={styles.splitCard} role="status">
            <GitFork size={18} />
            <div>
              <strong>{t(aligned ? 'compare.shared' : 'compare.split')}</strong>
              <small>{!aligned ? t('compare.stepN', { n: split }) : res?.blocked
                ? t('compare.noDirect', res.blocked) : t('compare.sharedHint')}</small>
            </div>
            <button type="button" className={`${ui.btn} ${ui.btnLime}`} onClick={resume}>
              <Play size={14} fill="currentColor" /> {t('compare.resume')}
            </button>
          </div>
        )}

        {total > 0 && (
          <div className={styles.transport}>
            <button type="button" className={styles.tBtn} onClick={() => seek(step - 1)} disabled={step <= first} aria-label={t('playback.prev')}>
              <SkipBack size={16} />
            </button>
            <button type="button" className={styles.playBtn} onClick={toggle} aria-label={playing ? t('playback.pause') : t('playback.play')}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <button
              type="button"
              className={styles.tBtn}
              onClick={() => {
                setAtSplit(false);
                if (step < total - 1) animateTo(step + 1);
              }}
              disabled={step >= total - 1}
              aria-label={t('playback.next')}
            >
              <SkipForward size={16} />
            </button>
            <div className={styles.tracks}>
              {sides.map((s) => (
                <div key={s.key} className={styles.track} style={{ ['--acc' as string]: s.accent }}>
                  {Array.from({ length: total - first }, (_, slot) => {
                    const j = slot + first;
                    const begin = firstStep(s.beta);
                    const { index, waiting } = clock.position(s.key, j);
                    const has = !waiting;
                    const fill = !has ? 0 : j < step ? 1 : j === step ? k : 0;
                    return (
                      <button key={j} type="button" disabled={!has} className={`${styles.seg} ${has ? '' : styles.segNone} ${j === step ? styles.segOn : ''}`}
                        onClick={() => seek(j)} aria-label={index <= begin ? t('playback.ground') : index <= 0
                          ? t('playback.entry', { n: index - begin }) : t('playback.goto', { n: index })}>
                        <i style={{ transform: `scaleX(${fill})` }} />
                      </button>
                    );
                  })}
                </div>
              ))}
              {split !== null && <span className={styles.splitMark} style={{ left: `${((split - first + 0.5) / (total - first)) * 100}%` }} />}
              {marker !== null && <span className={`${styles.splitMark} ${styles.sharedMark}`} style={{ left: `${((marker - first + 0.5) / (total - first)) * 100}%` }} />}
            </div>
            <span className={`mono ${styles.counter}`}>
              {step <= 0 ? <>{t('playback.setup')}<small> {step - first}/{-first}</small></> : shared ? <>
                {sides.map(s => <span key={s.key} style={{ color: s.accent }}>{String(clock.position(s.key, step).index).padStart(2, '0')}</span>)}
              </> : <>
                {String(step).padStart(2, '0')}
                <small>/{String(total - 1).padStart(2, '0')}</small>
              </>}
            </span>
            {marker !== null && (
              <button type="button" className={styles.jump} onClick={jump} title={t('compare.jump')} aria-label={t('compare.jump')}>
                <GitFork size={15} /> <span className={styles.hideNarrow}>{t('compare.jump')}</span>
              </button>
            )}
            {split === null && res?.a && res?.b && <span className={styles.same}>{t('compare.same')}</span>}
          </div>
        )}
      </main>
      <FooterNote />
    </div>
  );
}

function clampInt(v: string | null, lo: number, hi: number, d: number) {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function clampNum(v: string | null, lo: number, hi: number, d: number) {
  const n = Number.parseFloat(v ?? '');
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
