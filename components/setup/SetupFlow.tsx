'use client';

import { publicDemo } from '@/lib/publicDemo/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Camera, Check, GitCompareArrows, ImageUp, Ruler, Sparkles, User } from 'lucide-react';
import detected from '@/data/wall/wall.refined.json';
import { useRouter } from '@/i18n/navigation';
import { analyzePhoto, type VisionResult } from '@/lib/api';
import { bodyDims } from '@/lib/body/anthropometry';
import type { RouteCandidate } from '@/lib/vision/candidates';
import { GOALS, type Goal, type Limb, type Mobility, type Vec } from '@/lib/types';
import { PHOTO, ROUTES, ROUTE_IDS, WALL, WALL_H, sy, type RouteId } from '@/lib/wall';
import { WallStage } from '@/components/wall/WallStage';
import { HoldsLayer, RouteOverlay, WallDefs, WallPanels, routePath } from '@/components/wall/WallArt';
import { Climber, ClimberDefs } from '@/components/wall/Climber';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import { GlyphDefs } from '@/components/ui/Glyphs';
import { GoalIcon, MobilityIcon } from './SetupIcons';
import { MarkerReview } from './MarkerReview';
import { compactPhoto, preparePreview, samplePreview, type PhotoPreview } from './photoPreview';
import { CandidateLines, CandidateList, useRouteCandidates } from './RouteCandidates';
import styles from './SetupFlow.module.css';

type Phase = 'photo' | 'scanning' | 'route' | 'body';

const PX = WALL.pxPerCm;
const pxToSvg = (x: number, y: number) => ({ x: (x - WALL.originPx.x) / PX, y: WALL_H - (WALL.originPx.y - y) / PX });
const DETECTED = (detected as { holds: { id: string; center: Vec; outline: number[][] }[] }).holds.map((h) => ({
  id: h.id,
  y: pxToSvg(h.center.x, h.center.y).y,
  d: h.outline.map(([x, y], i) => {
    const p = pxToSvg(x, y);
    return `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }).join('') + 'Z',
}));

export function SetupFlow({ compactUploads = false }: { compactUploads?: boolean }) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('photo');
  const [vision, setVision] = useState<VisionResult | null>(null);
  const [preview, setPreview] = useState<PhotoPreview | null>(null);
  const [scan, setScan] = useState(0);
  const [routeId, setRouteId] = useState<RouteId | null>(null);
  const [hover, setHover] = useState<RouteId | null>(null);
  const [height, setHeight] = useState(162);
  const [ape, setApe] = useState(1);
  const [mobility, setMob] = useState<Mobility>('normal');
  const [goals, setGoals] = useState<Goal[]>(['stable']);
  const [dragOver, setDragOver] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const route = routeId ? ROUTES[routeId] : null;
  const shown = phase === 'body' ? route : hover ? ROUTES[hover] : null;
  const [wallHolds, setWallHolds] = useState(WALL.holds);
  const [candidates, setCandidates] = useState<RouteCandidate[]>([]);
  const suggestions = useRouteCandidates(candidates, WALL_H, 1, () => setRouteId(null));

  function selectRoute(id: RouteId) {
    suggestions.clear();
    setRouteId(id);
    setHover(null);
    setPhase('body');
  }

  // scanning sweep
  useEffect(() => {
    if (phase !== 'scanning') return;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 2200);
      setScan(k);
      if (k < 1) raf = requestAnimationFrame(tick);
      else timer = setTimeout(() => setPhase('route'), 650);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [phase]);

  async function choose(file: Blob | 'sample') {
    if (busy || (publicDemo && file !== 'sample')) return;
    setBusy(true);
    setFailed(false);
    setPhase('photo');
    suggestions.clear();
    setRouteId(null);
    setHover(null);
    setPreview(null);
    setVision(null);
    try {
      if (compactUploads && file !== 'sample') file = await compactPhoto(file);
      const res = await analyzePhoto(file);
      if (res.status === 'cached') {
        const sample = await samplePreview(res);
        setWallHolds(sample.holds);
        setCandidates(sample.candidates);
        setScan(0);
        setPhase('scanning');
      } else if (file !== 'sample') {
        setPreview(await preparePreview(file, res));
        return;
      }
      setVision(res);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  // The climber and ruler need 180 cm beside the route. Use the right side near the left edge.
  const startX = useMemo(() => {
    if (!route) return 0;
    const left = Math.min(...route.holds.map(h => h.center.x - h.w / 2));
    if (left >= 180) return left - 90;
    return Math.max(...route.holds.map(h => h.center.x + h.w / 2)) + 180;
  }, [route]);

  const dims = useMemo(() => bodyDims(height, ape), [height, ape]);
  const standing = useMemo(() => standingPose(dims, startX), [dims, startX]);
  const reachY = standing.ends.LH.y;

  const toggleGoal = (g: Goal) => setGoals((gs) => (gs.includes(g) ? gs.filter((x) => x !== g) : [...gs, g]));

  function start() {
    if (!routeId) return;
    setBusy(true);
    setFailed(false);
    const q = new URLSearchParams({ h: String(height), ape: ape.toFixed(2), mob: mobility, g: goals.join(',') });
    router.push(`/route/${routeId}?${q.toString()}`);
  }

  const wallVisible = phase === 'route' || phase === 'body';
  const photoOpacity = phase === 'photo' ? 0.5 : phase === 'scanning' ? 1 : 0;
  const stepDone = { photo: wallVisible, route: phase === 'body' && !!routeId };

  if (preview) return (
    <MarkerReview photo={preview} onBack={() => setPreview(null)} onSample={() => void choose('sample')} />
  );

  return (
    <div className={`${styles.shell} ${phase === 'route' ? styles.choosing : ''}`}>
      <GlyphDefs />
      <TopBar showHistory={!publicDemo} />
      <main className={styles.main}>
        <section
          className={`${styles.stageWrap} ${dragOver ? styles.dragOver : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!publicDemo) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files[0];
            if (f) void choose(f);
          }}
        >
          <WallStage ariaLabel={t('stage.wallLabel')}>
            <WallDefs routeColors={ROUTE_IDS.map((r) => ROUTES[r].color)} />
            <ClimberDefs />
            <g className={styles.fade} style={{ opacity: wallVisible ? 1 : 0 }}>
              <WallPanels />
              <HoldsLayer holds={shown ? WALL.holds : wallHolds} route={shown} othersDim={shown ? 0.55 : 0.7} />
              {shown && <RouteOverlay route={shown} opacity={phase === 'body' ? 0.5 : 1} />}
            </g>
            <image
              href={PHOTO.href}
              x={PHOTO.x}
              y={PHOTO.yTop}
              width={PHOTO.w}
              height={PHOTO.h}
              className={styles.fade}
              style={{ opacity: photoOpacity, transitionDuration: phase === 'route' ? '1.2s' : '.4s' }}
              preserveAspectRatio="none"
            />
            {(phase === 'scanning' || phase === 'route') && (
              <g className={styles.fade} style={{ opacity: phase === 'scanning' ? 1 : 0 }}>
                {DETECTED.map((h) => {
                  const yScan = PHOTO.yTop + scan * PHOTO.h;
                  return h.y < yScan ? <path key={h.id} d={h.d} className={styles.detected} /> : null;
                })}
                <rect x={PHOTO.x} y={PHOTO.yTop + scan * PHOTO.h - 16} width={PHOTO.w} height={16} fill="url(#scan-grad)" />
                <line x1={PHOTO.x} x2={PHOTO.x + PHOTO.w} y1={PHOTO.yTop + scan * PHOTO.h} y2={PHOTO.yTop + scan * PHOTO.h} stroke="#c8ef6b" strokeWidth={1.2} />
                <defs>
                  <linearGradient id="scan-grad" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stopColor="#c8ef6b" stopOpacity="0" />
                    <stop offset="1" stopColor="#c8ef6b" stopOpacity=".35" />
                  </linearGradient>
                </defs>
              </g>
            )}
            {phase === 'route' && !shown && (
              <>
                {candidates.length > 0 && <CandidateLines view={suggestions} />}
                {!suggestions.active && <RouteOverview locale={locale} onSelect={selectRoute} />}
              </>
            )}
            {phase === 'body' && route && (
              <g className="rise">
                <line x1={startX - 60} x2={startX + 70} y1={sy(reachY)} y2={sy(reachY)} stroke="#c8ef6b" strokeWidth={0.8} strokeDasharray="3 3" />
                <g transform={`translate(${startX - 62},${sy(reachY) - 4})`}>
                  <rect x={-2} y={-6.5} width={33} height={10} rx={3} fill="#c8ef6b" />
                  <text x={14.5} y={0.8} fontSize={5.4} textAnchor="middle" fontFamily="var(--font-mono)" fontWeight={700} fill="#1b230d">
                    {Math.round(reachY)} cm
                  </text>
                </g>
                <Ruler2 x={startX - 72} max={Math.ceil(reachY / 50) * 50} />
                <Climber d={dims} hip={standing.hip} ends={standing.ends} contacts={{ LH: false, RH: false, LF: true, RF: true }} />
              </g>
            )}
          </WallStage>

          {phase === 'photo' && (
            <div className={styles.hero}>
              <h1 className={`display ${styles.heroTitle}`}>
                {publicDemo ? t('setup.demoHero') : t('setup.heroA')}
                <br />
                <span>{t('setup.heroB')}</span>
              </h1>
              <div className={styles.heroActions}>
                <button type="button" className={`${ui.btn} ${ui.btnLime} ${styles.big}`} onClick={() => void choose('sample')} disabled={busy}>
                  <Sparkles size={18} /> {t('setup.trySample')}
                </button>
                {!publicDemo && <>
                  <button type="button" className={`${ui.btn} ${ui.btnGhost} ${styles.big}`} onClick={() => fileRef.current?.click()} disabled={busy}>
                    <ImageUp size={18} /> {t('setup.upload')}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void choose(f);
                      e.target.value = '';
                    }}
                  />
                </>}
              </div>
              {publicDemo && <p className={styles.demo}>{t('app.demoDescription')}</p>}
              {failed && <div role="alert" className={styles.notice}>{t('common.requestError')}</div>}
              {vision && vision.status !== 'cached' && (
                <div className={styles.notice} role="status">
                  {vision.status === 'analyzed' ? t('vision.unregistered') : t('vision.notAnalyzed')}
                </div>
              )}
            </div>
          )}

          {phase === 'scanning' && (
            <div className={styles.scanHud} role="status">
              <span className={styles.scanDot} />
              <span>{t('vision.scanning')}</span>
            </div>
          )}
        </section>

        <aside className={styles.rail}>
          <Step n={1} icon={<Camera size={16} />} title={t('setup.step1')} active={phase === 'photo' || phase === 'scanning'} done={stepDone.photo}>
            {stepDone.photo && vision?.status === 'cached' && (
              <div className={styles.summary}>
                <span className={styles.thumb} style={{ backgroundImage: `url(${PHOTO.href})` }} />
                <details className={styles.wallInfo}>
                  <summary>{t('setup.sampleWall')}</summary>
                  <small className="mono">{WALL.wall.widthCm} × {WALL.wall.heightCm} cm</small>
                  <small>{vision.autoDetected} {t('vision.auto')} · {vision.manualCorrections} {t('vision.manual')}</small>
                </details>
              </div>
            )}
          </Step>

          <Step n={2} icon={<span className={styles.swatchIcon} />} title={t('setup.step2')} active={phase === 'route'} done={!!stepDone.route} onReopen={() => wallVisible && setPhase('route')}>
            {phase === 'body' && route && (
              <div className={styles.summary}>
                <span className={ui.dot} style={{ background: route.color }} />
                <strong>{route.name[locale]}</strong>
                <small>{t('setup.holds', { n: route.holds.length })}</small>
              </div>
            )}
            {phase === 'route' && (
              <div className={styles.routes} onMouseLeave={() => setHover(null)}>
                {ROUTE_IDS.map((id) => {
                  const r = ROUTES[id];
                  const on = routeId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`${styles.routeCard} ${on ? styles.routeOn : ''}`}
                      style={{ ['--rc' as string]: r.color }}
                      onMouseEnter={() => setHover(id)}
                      onFocus={() => setHover(id)}
                      onBlur={() => setHover(null)}
                      onClick={() => selectRoute(id)}
                      aria-pressed={on}
                    >
                      <span className={styles.routeBlob} />
                      <span className={styles.routeName}>{r.name[locale]}</span>
                      <span className={`mono ${styles.routeMeta}`}>
                        {r.grade && `${r.grade} · `}{t('setup.holds', { n: r.holds.length })}
                      </span>
                      {on && <Check className={styles.routeCheck} size={16} />}
                    </button>
                  );
                })}
              </div>
            )}
            {phase === 'route' && candidates.length > 0 && <CandidateList view={suggestions} showIds />}
          </Step>

          <Step n={3} icon={<User size={16} />} title={t('setup.step3')} active={phase === 'body'} done={false}>
            {phase === 'body' && route && (
              <div className={styles.body}>
                <label className={styles.field}>
                  <span className={styles.fieldHead}>
                    <Ruler size={14} /> {t('setup.height')}
                    <b className="mono">{height} cm</b>
                  </span>
                  <input type="range" min={140} max={200} step={1} value={height} onChange={(e) => setHeight(+e.target.value)} className={styles.range} />
                  <span className={styles.presets}>
                    {[155, 162, 170, 180].map((h) => (
                      <button key={h} type="button" className={h === height ? styles.presetOn : ''} onClick={() => setHeight(h)}>
                        {h}
                      </button>
                    ))}
                  </span>
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldHead}>
                    {t('setup.ape')}
                    <b className="mono">{ape.toFixed(2)}</b>
                  </span>
                  <input type="range" min={0.94} max={1.06} step={0.01} value={ape} onChange={(e) => setApe(+e.target.value)} className={styles.range} />
                </label>
                <div className={styles.field}>
                  <span className={styles.fieldHead}>{t('setup.mobility')}</span>
                  <div className={styles.segment}>
                    {(['stiff', 'normal', 'flexible'] as const).map((m) => (
                      <button key={m} type="button" className={m === mobility ? styles.segOn : ''} onClick={() => setMob(m)} aria-pressed={m === mobility}>
                        <MobilityIcon kind={m} />
                        {t(`mobility.${m}`)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={styles.field}>
                  <span className={styles.fieldHead}>{t('setup.goals')}</span>
                  <div className={styles.goals}>
                    {GOALS.map((g) => (
                      <button key={g} type="button" className={goals.includes(g) ? styles.goalOn : ''} onClick={() => toggleGoal(g)} aria-pressed={goals.includes(g)}>
                        <GoalIcon goal={g} />
                        {t(`goal.${g}`)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Step>

          {failed && phase === 'body' && <p role="alert">{t('common.requestError')}</p>}
          <div className={styles.cta}>
            <button type="button" className={`${ui.btn} ${ui.btnLime} ${styles.go}`} disabled={busy || phase !== 'body' || !route} onClick={start}>
              {t('setup.read')} <ArrowRight size={18} />
            </button>
            {phase === 'body' && route && (
              <button
                type="button"
                className={`${ui.btn} ${ui.btnGhost}`}
                onClick={() => router.push(`/route/${route.id}/compare?h1=${height}&h2=${height <= 171 ? 180 : 162}&ape=${ape.toFixed(2)}`)}
                title={t('setup.compare')}
              >
                <GitCompareArrows size={18} />
              </button>
            )}
          </div>
        </aside>
      </main>
      <FooterNote />
    </div>
  );
}

function RouteOverview({ locale, onSelect }: { locale: 'ja' | 'en'; onSelect: (id: RouteId) => void }) {
  return ROUTE_IDS.map(id => {
    const { holds, name, color } = ROUTES[id];
    const top = holds.find(h => h.isTop)!;
    const d = routePath(holds);
    return (
      <g key={id} className={styles.trail} color={color} aria-label={name[locale]} onClick={() => onSelect(id)}>
        <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
        <path d={d} className={styles.trailLine} />
        {holds.map(h => (
          <circle key={h.id} cx={h.center.x} cy={sy(h.center.y)} r={Math.max(h.w, h.h) / 2 + 3}
            stroke="currentColor" strokeWidth={h.isStart || h.isTop ? 3 : 1.5}
            fill="currentColor" fillOpacity={h.usage === 'foot' ? 0.12 : 0.32} />
        ))}
        <g className={styles.trailName} transform={`translate(${top.center.x - 30},${sy(top.center.y) - top.h / 2 - 19})`}>
          <rect x={-37} y={-11} width={74} height={22} rx={11} fill="currentColor" />
          <text textAnchor="middle" y={4.5} fontSize={12} fontWeight={900} fill="#101115">{name[locale]}</text>
        </g>
      </g>
    );
  });
}

function Step({ n, icon, title, active, done, children, onReopen }: { n: number; icon: React.ReactNode; title: string; active: boolean; done: boolean; children?: React.ReactNode; onReopen?: () => void }) {
  return (
    <section className={`${styles.step} ${active ? styles.stepActive : ''} ${done ? styles.stepDone : ''}`}>
      <button type="button" className={styles.stepHead} onClick={onReopen} disabled={!onReopen || active}>
        <span className={styles.stepNum}>{done ? <Check size={14} /> : n}</span>
        <span className={styles.stepIcon}>{icon}</span>
        <span className={styles.stepTitle}>{title}</span>
      </button>
      {children && <div className={styles.stepBody}>{children}</div>}
    </section>
  );
}

function Ruler2({ x, max }: { x: number; max: number }) {
  const ticks = [];
  for (let y = 0; y <= max; y += 10) ticks.push(y);
  return (
    <g opacity={0.7}>
      <line x1={x} x2={x} y1={sy(0)} y2={sy(max)} stroke="#f4f1e8" strokeOpacity={0.3} strokeWidth={0.5} />
      {ticks.map((y) => (
        <g key={y}>
          <line x1={x} x2={x + (y % 50 ? 2.5 : 5)} y1={sy(y)} y2={sy(y)} stroke="#f4f1e8" strokeOpacity={y % 50 ? 0.3 : 0.6} strokeWidth={0.5} />
          {y % 50 === 0 && y > 0 && (
            <text x={x - 2} y={sy(y) + 1.6} fontSize={4.4} textAnchor="end" fill="#f4f1e8" fillOpacity={0.55} fontFamily="var(--font-mono)">
              {y}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}

/** Standing next to the wall, left arm reaching straight up. */
function standingPose(d: ReturnType<typeof bodyDims>, x: number): { hip: Vec; ends: Record<Limb, Vec> } {
  const legIn = Math.sqrt(d.leg ** 2 - d.dH ** 2) * 0.985;
  const hip = { x, y: legIn };
  const sh = hip.y + d.torso;
  const armIn = Math.sqrt(d.arm ** 2 - d.dS ** 2);
  return {
    hip,
    ends: {
      LH: { x: x - d.shoulderW / 2 - 2, y: sh + armIn * 0.995 },
      RH: { x: x + d.shoulderW / 2 + 10, y: sh - armIn * 0.78 },
      LF: { x: x - d.hipW / 2 - 1, y: 0.5 },
      RF: { x: x + d.hipW / 2 + 1, y: 0.5 },
    },
  };
}
