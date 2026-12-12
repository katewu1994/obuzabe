'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Crosshair, Download, Image as ImageIcon, LayoutGrid, MousePointer2, Plus, Ruler, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { holdType } from '@/lib/planner/signature';
import { RouteFileSchema, WallTruthSchema, type Hold, type HoldType, type RouteFile, type Vec, type WallHold } from '@/lib/types';
import { calibrateRoute, calibrateWall, validDirection, validNewScale } from '@/lib/vision/calibration';
import { PHOTO, ROUTES, ROUTE_IDS, VIVID, WALL, WALL_H, WALL_W, routeBounds, smoothPath, toSvg, type RouteId } from '@/lib/wall';
import { PhotoStage, type ViewBox } from '@/components/wall/PhotoStage';
import { WallPanels } from '@/components/wall/WallArt';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import { HoldGlyph } from '@/components/ui/Glyphs';
import styles from './Annotate.module.css';

type Scope = RouteId | 'wall';
type Mode = 'select' | 'calib' | 'add';
type Doc = { routes: Record<RouteId, RouteFile>; wall: WallHold[]; pxPerCm: number };

/** Key order of spec 4.3: 1–8 base types, 9 volume, 0 unknown. */
const TYPES: { key: string; type: HoldType }[] = [
  { key: '1', type: 'jug' }, { key: '2', type: 'pocket' }, { key: '3', type: 'crimp' }, { key: '4', type: 'foothold' }, { key: '5', type: 'pinch' },
  { key: '6', type: 'sloper' }, { key: '7', type: 'sidepull' }, { key: '8', type: 'undercling' }, { key: '9', type: 'volume' }, { key: '0', type: 'unknown' },
];
const PHOTO_BOX: ViewBox = { x: PHOTO.x - 8, y: PHOTO.yTop - 8, w: PHOTO.w + 16, h: PHOTO.h + 16 };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const r1 = (n: number) => Math.round(n * 10) / 10;

export function AnnotateTool() {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const [doc, setDoc] = useState<Doc>(() => ({ routes: clone(ROUTES), wall: clone(WALL.holds), pxPerCm: WALL.pxPerCm }));
  const [past, setPast] = useState<Doc[]>([]);
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<Scope>('coral');
  const [view, setView] = useState<'photo' | 'sim'>('photo');
  const [mode, setMode] = useState<Mode>('select');
  const [sel, setSel] = useState<string | null>(null);
  const [calib, setCalib] = useState<Vec[]>([]);
  const [calibCm, setCalibCm] = useState(20);
  const { pxPerCm } = doc;
  const cm = (n: number) => r1(n * WALL.pxPerCm / pxPerCm);
  const [toast, setToast] = useState<string | null>(null);
  const svgRef = useRef<SVGGElement>(null);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(id);
  }, [toast]);

  const route = scope === 'wall' ? null : doc.routes[scope];
  const focus = useMemo<ViewBox>(() => scope === 'wall' ? PHOTO_BOX : routeBounds(ROUTES[scope], 70), [scope]);

  // ---------- mutations (with undo) ----------
  const mutate = useCallback((fn: (d: Doc) => void, id?: string) => {
    setDoc((d) => {
      setPast((p) => [...p.slice(-49), d]);
      const next = clone(d);
      fn(next);
      return next;
    });
    if (id) setEdited((e) => new Set(e).add(id));
  }, []);
  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      setDoc(p[p.length - 1]);
      return p.slice(0, -1);
    });
  }, []);

  const selRouteHold: Hold | null = route && sel ? route.holds.find((h) => h.id === sel) ?? null : null;
  const selWallHold: WallHold | null = sel
    ? scope === 'wall'
      ? doc.wall.find((h) => h.id === sel) ?? null
      : doc.wall.find((h) => h.route === scope && h.routeHoldId === sel) ?? null
    : null;

  const editRoute = (fn: (h: Hold) => void) => {
    if (!route || !sel) return;
    mutate((d) => {
      const h = d.routes[route.id as RouteId].holds.find((x) => x.id === sel);
      if (h) fn(h);
      const w = d.wall.find((x) => x.route === route.id && x.routeHoldId === sel);
      if (w && h) w.shape = h.shape;
    }, `${scope}:${sel}`);
  };
  const editWall = (fn: (h: WallHold) => void) => {
    if (!sel) return;
    mutate((d) => {
      const w = d.wall.find((x) => x.id === sel);
      if (w) fn(w);
    }, `wall:${sel}`);
  };

  const setType = (type: HoldType) => {
    if (route && selRouteHold) {
      editRoute((h) => {
        if (type === 'sidepull') {
          h.grip = 'sidepull';
          h.loadDir = h.loadDir === 0 || h.loadDir === 180 ? h.loadDir : 180;
        } else if (type === 'undercling') {
          h.grip = 'undercling';
          h.loadDir = 90;
        } else {
          if (h.grip !== 'pull' || type === 'foothold') h.loadDir = null;
          h.shape = type;
          h.grip = 'pull';
          if (type === 'foothold') h.usage = 'foot';
        }
      });
    } else if (scope === 'wall' && selWallHold && type !== 'sidepull' && type !== 'undercling') {
      editWall((w) => {
        w.shape = type;
      });
    }
  };

  const remove = () => {
    if (!sel) return;
    if (route) {
      const id = sel;
      mutate((d) => {
        const r = d.routes[route.id as RouteId];
        r.holds = r.holds.filter((h) => h.id !== id);
        const w = d.wall.find((x) => x.route === route.id && x.routeHoldId === id);
        if (w) {
          w.route = null;
          w.routeHoldId = null;
        }
      }, `${scope}:${id}`);
    } else {
      const id = sel;
      mutate((d) => {
        d.wall = d.wall.filter((h) => h.id !== id);
      }, `wall:${id}`);
    }
    setSel(null);
  };

  const addAt = (p: Vec) => {
    const ring = Array.from({ length: 12 }, (_, i) => ({ x: r1(p.x + 5 * Math.cos((i / 12) * Math.PI * 2)), y: r1(p.y + 4 * Math.sin((i / 12) * Math.PI * 2)) }));
    const wid = `M${String(doc.wall.length + 1).padStart(3, '0')}`;
    if (route) {
      const prefix = route.id[0].toUpperCase();
      const n = Math.max(0, ...route.holds.map((h) => Number.parseInt(h.id.slice(1), 10) || 0)) + 1;
      const id = `${prefix}${String(n).padStart(2, '0')}`;
      mutate((d) => {
        d.routes[route.id as RouteId].holds.push({
          id, sourceId: wid, center: { x: r1(p.x), y: r1(p.y) }, w: 10, h: 8, outline: ring, shape: 'unknown', grip: 'pull', usage: 'both',
          handPoint: { x: r1(p.x), y: r1(p.y + 4 - 1.2) }, footPoint: { x: r1(p.x), y: r1(p.y + 4) }, loadDir: null, isStart: false, isTop: false,
        });
        d.wall.push({ id: wid, route: route.id, routeHoldId: id, color: route.color, shape: 'unknown', center: { x: r1(p.x), y: r1(p.y) }, w: 10, h: 8, outline: ring, manual: true, pcaDeg: 0 });
      }, `${scope}:${id}`);
      setSel(id);
    } else {
      mutate((d) => {
        d.wall.push({ id: wid, route: null, routeHoldId: null, color: 'grey', shape: 'unknown', center: { x: r1(p.x), y: r1(p.y) }, w: 10, h: 8, outline: ring, manual: true, pcaDeg: 0 });
      }, `wall:${wid}`);
      setSel(wid);
    }
    setMode('select');
  };

  // ---------- pointer → wall cm ----------
  const toCm = (e: { clientX: number; clientY: number }): Vec | null => {
    const g = svgRef.current;
    const svg = g?.ownerSVGElement;
    const m = g?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(m.inverse());
    return { x: p.x, y: WALL_H - p.y };
  };

  const onCanvasClick = (e: React.MouseEvent) => {
    if (mode === 'select') return;
    const p = toCm(e);
    if (!p) return;
    if (mode === 'add') addAt(p);
    if (mode === 'calib') setCalib((c) => (c.length >= 2 ? [p] : [...c, p]));
  };

  // drag hand / foot points
  const drag = useRef<{ kind: 'handPoint' | 'footPoint'; id: string; moved: boolean } | null>(null);
  const startDrag = (kind: 'handPoint' | 'footPoint') => (e: RPointerEvent) => {
    if (!selRouteHold) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, id: selRouteHold.id, moved: false };
    setPast((p) => [...p.slice(-49), doc]);
  };
  const onDragMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d || !route) return;
    const p = toCm(e);
    if (!p) return;
    d.moved = true;
    setDoc((doc0) => {
      const next = clone(doc0);
      const h = next.routes[route.id as RouteId].holds.find((x) => x.id === d.id);
      if (h) h[d.kind] = { x: r1(p.x), y: r1(p.y) };
      return next;
    });
  };
  const endDrag = () => {
    const d = drag.current;
    if (d?.moved) setEdited((s) => new Set(s).add(`${scope}:${d.id}`));
    else if (d) setPast((p) => p.slice(0, -1));
    drag.current = null;
  };

  // ---------- keyboard (spec 4.1 step 4) ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select')) return;
      const k = e.key;
      if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
        return;
      }
      if (k === 'z' || k === 'Z') return undo();
      if (k === 'Escape') {
        setMode('select');
        setSel(null);
        return;
      }
      if (k === 'n' || k === 'N') return setMode('add');
      if (!sel) return;
      const ty = TYPES.find((x) => x.key === k);
      if (ty) return setType(ty.type);
      if (k === 'Delete' || k === 'Backspace') return remove();
      if (!selRouteHold) return;
      const lk = k.toLowerCase();
      if (lk === 'h') editRoute((h) => { h.usage = 'hand'; });
      else if (lk === 'f') editRoute((h) => { h.usage = 'foot'; });
      else if (lk === 'b') editRoute((h) => { h.usage = 'both'; });
      else if (lk === 's') editRoute((h) => { h.isStart = !h.isStart; });
      else if (lk === 'g') editRoute((h) => { h.isTop = !h.isTop; });
      else if (k === 'ArrowLeft' && selRouteHold.grip === 'sidepull') editRoute((h) => { h.loadDir = 180; });
      else if (k === 'ArrowRight' && selRouteHold.grip === 'sidepull') editRoute((h) => { h.loadDir = 0; });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- validation / export ----------
  const exportDoc = useMemo(() => {
    if (route) {
      const data = calibrateRoute(route, pxPerCm);
      data.annotation.annotatedAt = new Date().toISOString().slice(0, 10);
      return { name: `${route.id}.json`, data };
    }
    const stats = { ...WALL.stats, manualCorrections: WALL.stats.manualCorrections + edited.size };
    return { name: 'wall.json', data: calibrateWall({ ...WALL, stats, holds: doc.wall }, pxPerCm) };
  }, [route, doc.wall, pxPerCm, edited.size]);
  const issues = useMemo(() => {
    const res = route ? RouteFileSchema.safeParse(exportDoc.data) : WallTruthSchema.safeParse(exportDoc.data);
    const list = res.success ? [] : res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    if (route) {
      if (!route.holds.some((h) => h.isStart)) list.push('holds: no start');
      if (!route.holds.some((h) => h.isTop)) list.push('holds: no top');
    }
    return list;
  }, [exportDoc, route]);
  const download = () => {
    if (issues.length) return;
    const blob = new Blob([JSON.stringify(exportDoc.data, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exportDoc.name;
    a.click();
    URL.revokeObjectURL(a.href);
    setToast(t('annotate.exported'));
  };

  // ---------- drawing ----------
  const wallList = doc.wall;
  const inScope = (w: WallHold) => (scope === 'wall' ? true : w.route === scope);
  const calibPx = calib.length === 2 ? Math.hypot(calib[0].x - calib[1].x, calib[0].y - calib[1].y) * WALL.pxPerCm : null;
  const measured = (calibPx ?? 0) / calibCm;

  const shownType = selRouteHold ? holdType(selRouteHold) : selWallHold?.shape ?? null;
  const routeCount = route ? route.holds.length : wallList.length;

  return (
    <div className={styles.shell}>
      <TopBar>
        <span className={`${ui.badge} ${ui.badgeAmber}`}>{t('demo.admin')}</span>
        <Link href="/admin/demo" className={ui.pill}>
          <LayoutGrid size={14} /> {t('annotate.demoLink')}
        </Link>
      </TopBar>

      <main className={styles.main}>
        <section className={`${styles.canvas} ${mode !== 'select' ? styles.crosshair : ''}`} onClick={onCanvasClick}>
          <PhotoStage focus={focus} ariaLabel={t('annotate.title')}>
            <g ref={svgRef} onPointerMove={onDragMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
              <rect x={-40} y={-40} width={WALL_W + 80} height={WALL_H + 80} fill="transparent" />
              {view === 'sim' ? <WallPanels /> : null}
              <image href={PHOTO.href} x={PHOTO.x} y={PHOTO.yTop} width={PHOTO.w} height={PHOTO.h} opacity={view === 'photo' ? 1 : 0.18} preserveAspectRatio="none" />
              {wallList.map((w) => {
                const on = inScope(w);
                const id = scope === 'wall' ? w.id : w.routeHoldId;
                const isSel = !!id && id === sel && on;
                const rc = w.route && w.route in doc.routes ? doc.routes[w.route as RouteId].color : null;
                return (
                  <path
                    key={w.id}
                    d={smoothPath(w.outline)}
                    className={`${styles.hold} ${on ? styles.holdOn : styles.holdOff} ${isSel ? styles.holdSel : ''} ${w.manual ? styles.holdManual : ''}`}
                    style={{ ['--hc' as string]: rc ?? VIVID[w.color] ?? '#f4f1e8' }}
                    onClick={(e) => {
                      if (mode !== 'select' || !on || !id) return;
                      e.stopPropagation();
                      setSel(id);
                    }}
                  />
                );
              })}
              {route?.holds.map((h) => {
                const c = toSvg(h.center);
                return (
                  <g key={h.id} className={styles.tagG} pointerEvents="none">
                    {h.usage !== 'foot' && <LoadArrow h={h} selected={h.id === sel} />}
                    <text x={c.x} y={c.y - h.h / 2 - 2.5} textAnchor="middle" className={`mono ${styles.tag}`}>
                      {h.id}
                      {h.isStart ? ' S' : ''}
                      {h.isTop ? ' G' : ''}
                    </text>
                  </g>
                );
              })}
              {selRouteHold && <SelectionOverlay h={selRouteHold} onHand={startDrag('handPoint')} onFoot={startDrag('footPoint')} />}
              {calib.map((p, i) => {
                const s = toSvg(p);
                return <circle key={i} cx={s.x} cy={s.y} r={2.2} className={styles.calibPt} />;
              })}
              {calib.length === 2 && <line x1={toSvg(calib[0]).x} y1={toSvg(calib[0]).y} x2={toSvg(calib[1]).x} y2={toSvg(calib[1]).y} className={styles.calibLine} />}
            </g>
          </PhotoStage>

          <div className={styles.toolbar} data-nopan onClick={(e) => e.stopPropagation()}>
            <div className={styles.seg}>
              {([...ROUTE_IDS, 'wall'] as const).map((s) => (
                <button key={s} type="button" className={scope === s ? styles.segOn : ''} onClick={() => { setScope(s); setSel(null); }}>
                  {s === 'wall' ? t('annotate.allHolds') : (
                    <>
                      <span className={ui.dot} style={{ background: ROUTES[s].color }} /> {ROUTES[s].name[locale]}
                    </>
                  )}
                </button>
              ))}
            </div>
            <div className={styles.seg}>
              <button type="button" className={view === 'photo' ? styles.segOn : ''} onClick={() => setView('photo')} title={t('annotate.photo')}>
                <ImageIcon size={14} />
              </button>
              <button type="button" className={view === 'sim' ? styles.segOn : ''} onClick={() => setView('sim')} title={t('annotate.sim')}>
                <LayoutGrid size={14} />
              </button>
            </div>
            <div className={styles.seg}>
              <button type="button" className={mode === 'select' ? styles.segOn : ''} onClick={() => setMode('select')} title={t('annotate.selected')}>
                <MousePointer2 size={14} />
              </button>
              <button type="button" className={mode === 'add' ? styles.segOn : ''} onClick={() => setMode('add')} title={t('annotate.add')}>
                <Plus size={14} />
              </button>
              <button type="button" className={mode === 'calib' ? styles.segOn : ''} onClick={() => { setMode('calib'); setCalib([]); }} title={t('annotate.calibrate')}>
                <Ruler size={14} />
              </button>
            </div>
            <button type="button" className={styles.iconBtn} onClick={undo} disabled={!past.length} title={t('annotate.undo')}>
              <Undo2 size={15} />
            </button>
          </div>

          {mode !== 'select' && (
            <div className={styles.modeHint} data-nopan onClick={(e) => e.stopPropagation()}>
              <Crosshair size={14} />
              {mode === 'add' ? t('annotate.addHint') : calibPx === null && t('annotate.calibHint')}
              {mode === 'calib' && calibPx !== null && (
                <span className={styles.calibForm}>
                  <label>
                    {t('annotate.distance')}
                    <input type="number" min={1} max={500} value={calibCm} onChange={(e) => setCalibCm(Math.max(1, Number(e.target.value) || 1))} />
                    cm
                  </label>
                  <b className="mono" role="status">{t('annotate.calibDone', { px: measured.toFixed(3), cm: calibCm })}
                    {!validNewScale(measured) && <><br />{t('annotate.calibRange')}</>}
                  </b>
                  <button type="button" className={`${ui.btn} ${ui.btnLime}`} disabled={!validNewScale(measured)} onClick={() => {
                    mutate(d => { d.pxPerCm = Number(measured.toFixed(3)); });
                    setMode('select');
                    setCalib([]);
                  }}>
                    {t('annotate.apply')}
                  </button>
                </span>
              )}
              <button type="button" className={styles.linkBtn} onClick={() => { setMode('select'); setCalib([]); }}>
                {t('annotate.cancel')}
              </button>
            </div>
          )}
        </section>

        <aside className={styles.side}>
          <div className={styles.stats}>
            <div>
              <span className="mono">{WALL.stats.autoDetected}</span>
              <small>{t('vision.auto')}</small>
            </div>
            <div>
              <span className="mono">{WALL.stats.manualCorrections + edited.size}</span>
              <small>{t('vision.manual')}</small>
            </div>
            <div>
              <span className="mono">{pxPerCm.toFixed(3)}</span>
              <small>{t(validNewScale(pxPerCm) ? 'annotate.pxPerCm' : 'annotate.sampleScale')}</small>
            </div>
          </div>

          <section className={styles.card}>
            {!sel || (!selRouteHold && !selWallHold) ? (
              <div className={styles.empty}>
                <MousePointer2 size={22} />
                <p>{t('annotate.none')}</p>
                {route && <small>{t('annotate.arrowKey')}</small>}
                <small className="mono">{route ? t('annotate.routeHolds') : t('annotate.allHolds')} · {t('annotate.holdsN', { n: routeCount })}</small>
              </div>
            ) : (
              <>
                <header className={styles.selHead}>
                  <span className={styles.selSwatch} style={{ background: route?.color ?? '#f4f1e8' }} />
                  <strong className="mono">{sel}</strong>
                  {selWallHold && <span className={`${ui.badge} ${selWallHold.manual ? ui.badgeAmber : ''}`}>{selWallHold.manual ? t('annotate.manual') : t('annotate.auto')}</span>}
                  {(selRouteHold ?? selWallHold) && (
                    <span className={`mono ${styles.dim}`}>
                      {cm((selRouteHold ?? selWallHold)!.w)} × {cm((selRouteHold ?? selWallHold)!.h)} cm
                    </span>
                  )}
                  <button type="button" className={styles.iconBtn} onClick={remove} title={t('annotate.delete')}>
                    <Trash2 size={15} />
                  </button>
                </header>

                <h3>{t('annotate.shape')}</h3>
                <div className={styles.types}>
                  {TYPES.map(({ key, type }) => {
                    const gripOnly = type === 'sidepull' || type === 'undercling';
                    const on = gripOnly ? selRouteHold?.grip === type : selRouteHold ? selRouteHold.shape === type : selWallHold?.shape === type;
                    return (
                      <button key={type} type="button" className={`${styles.type} ${on ? styles.typeOn : ''} ${shownType === type ? styles.typeShown : ''}`} onClick={() => setType(type)} disabled={gripOnly && !selRouteHold}>
                        <kbd>{key}</kbd>
                        <HoldGlyph type={type} size={20} />
                        <span>{t(`holdType.${type}`)}</span>
                      </button>
                    );
                  })}
                </div>

                {selRouteHold && (
                  <>
                    <h3>{t('annotate.usage')}</h3>
                    <div className={styles.seg3}>
                      {(['hand', 'foot', 'both'] as const).map((u) => (
                        <button key={u} type="button" className={selRouteHold.usage === u ? styles.segOn : ''} onClick={() => editRoute((h) => { h.usage = u; })}>
                          <kbd>{u === 'hand' ? 'H' : u === 'foot' ? 'F' : 'B'}</kbd> {t(`annotate.${u}`)}
                        </button>
                      ))}
                    </div>
                    <div className={styles.seg3}>
                      <button type="button" className={selRouteHold.isStart ? styles.segOn : ''} onClick={() => editRoute((h) => { h.isStart = !h.isStart; })}>
                        <kbd>S</kbd> {t('annotate.start')}
                      </button>
                      <button type="button" className={selRouteHold.isTop ? styles.segOn : ''} onClick={() => editRoute((h) => { h.isTop = !h.isTop; })}>
                        <kbd>G</kbd> {t('annotate.top')}
                      </button>
                    </div>

                    {(selRouteHold.usage !== 'foot' || selRouteHold.grip !== 'pull') && (
                      <>
                        <h3>{t('annotate.loadDir')}</h3>
                        <div className={styles.dialRow}>
                          <Dial value={selRouteHold.loadDir} onPick={(deg) => editRoute((h) => { h.loadDir = deg; })} color={route!.color} />
                          <div className={styles.dialInfo}>
                            <b className="mono">{selRouteHold.loadDir === null ? t('annotate.defaultDir') : `${selRouteHold.loadDir}°`}</b>
                            <small>{t('annotate.loadDirHint')}</small>
                            <small>{t('annotate.arrowKey')}</small>
                            {!validDirection(selRouteHold.grip, selRouteHold.loadDir) && (
                              <strong role="alert">{t(selRouteHold.grip === 'sidepull' ? 'annotate.sideDir' : 'annotate.underDir')}</strong>
                            )}
                            {selRouteHold.grip === 'pull' && selRouteHold.loadDir !== null && (
                              <button type="button" className={styles.linkBtn} onClick={() => editRoute((h) => { h.loadDir = null; })}>
                                {t('annotate.unset')}
                              </button>
                            )}
                          </div>
                        </div>
                      </>
                    )}

                    <div className={styles.points}>
                      <span>
                        <i className={styles.dotHand} /> {t('annotate.handPoint')} <b className="mono">{cm(selRouteHold.handPoint.x)}, {cm(selRouteHold.handPoint.y)}</b>
                      </span>
                      <span>
                        <i className={styles.dotFoot} /> {t('annotate.footPoint')} <b className="mono">{cm(selRouteHold.footPoint.x)}, {cm(selRouteHold.footPoint.y)}</b>
                      </span>
                      <small>{t('annotate.points')}</small>
                    </div>
                  </>
                )}
              </>
            )}
          </section>

          <section className={styles.keys}>
            <h3>{t('annotate.shortcuts')}</h3>
            <ul>
              <li><kbd>1</kbd>–<kbd>0</kbd> {t('annotate.shape')}</li>
              <li><kbd>H</kbd><kbd>F</kbd><kbd>B</kbd> {t('annotate.usage')}</li>
              <li><kbd>S</kbd><kbd>G</kbd> {t('annotate.start')} / {t('annotate.top')}</li>
              <li><kbd>←</kbd><kbd>→</kbd> {t('annotate.side')}</li>
              <li><kbd>N</kbd> {t('annotate.add')}</li>
              <li><kbd>Del</kbd> {t('annotate.delete')}</li>
              <li><kbd>Z</kbd> {t('annotate.undo')}</li>
            </ul>
          </section>

          <div className={styles.exportBar}>
            <span className={`${styles.valid} ${issues.length ? styles.invalid : ''}`} title={issues.slice(0, 6).join('\n')}>
              {issues.length ? <TriangleAlert size={14} /> : <Check size={14} />}
              {issues.length ? t('annotate.invalid', { n: issues.length }) : t('annotate.valid')}
              <small className="mono">{exportDoc.name}</small>
            </span>
            <button type="button" className={`${ui.btn} ${ui.btnLime}`} onClick={download} disabled={issues.length > 0}>
              <Download size={15} /> {t('annotate.export')}
            </button>
          </div>
        </aside>
      </main>
      <FooterNote />
      {toast && (
        <div className={styles.toast} role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function LoadArrow({ h, selected }: { h: Hold; selected: boolean }) {
  const c = toSvg(h.center);
  const angle = h.loadDir ?? 270;
  const length = Math.max(h.w, h.h) / 2 + 9;
  const color = selected ? '#c8ef6b' : h.loadDir === null ? '#fff' : '#ffcd78';
  return (
    <g transform={`translate(${c.x} ${c.y}) rotate(${-angle})`}>
      <g strokeDasharray={h.loadDir === null ? '2.3 1.7' : undefined}>
        <line x2={length - 2} stroke="#121216" strokeWidth={2} />
        <line x2={length - 2} stroke={color} strokeWidth={1.1} />
      </g>
      <path d={`M${length} 0l-4 -2.3v4.6Z`} fill={color} stroke="#121216" strokeWidth={0.5} />
    </g>
  );
}

function SelectionOverlay({ h, onHand, onFoot }: { h: Hold; onHand: (e: RPointerEvent) => void; onFoot: (e: RPointerEvent) => void }) {
  const c = toSvg(h.center);
  const hp = toSvg(h.handPoint);
  const fp = toSvg(h.footPoint);
  const pad = 2.5;
  const x0 = c.x - h.w / 2 - pad, y0 = c.y - h.h / 2 - pad, w = h.w + pad * 2, hh = h.h + pad * 2;
  const corner = 3;
  return (
    <g data-nopan>
      <path
        d={`M${x0},${y0 + corner}V${y0}H${x0 + corner} M${x0 + w - corner},${y0}H${x0 + w}V${y0 + corner} M${x0 + w},${y0 + hh - corner}V${y0 + hh}H${x0 + w - corner} M${x0 + corner},${y0 + hh}H${x0}V${y0 + hh - corner}`}
        fill="none"
        stroke="#c8ef6b"
        strokeWidth={0.9}
        pointerEvents="none"
      />
      <line x1={hp.x} y1={hp.y} x2={fp.x} y2={fp.y} stroke="rgba(255,255,255,.35)" strokeWidth={0.4} strokeDasharray="1 1" pointerEvents="none" />
      <circle cx={fp.x} cy={fp.y} r={1.9} fill="#b8b3ec" stroke="#121216" strokeWidth={0.6} style={{ cursor: 'grab' }} onPointerDown={onFoot} />
      <circle cx={hp.x} cy={hp.y} r={1.9} fill="#c8ef6b" stroke="#121216" strokeWidth={0.6} style={{ cursor: 'grab' }} onPointerDown={onHand} />
    </g>
  );
}

/** Click-to-set body-position dial: 0° right, 90° up (spec 4.2). */
function Dial({ value, onPick, color }: { value: number | null; onPick: (deg: number) => void; color: string }) {
  const R = 34;
  const angle = value ?? 270;
  return (
    <svg
      width={R * 2 + 8}
      height={R * 2 + 8}
      viewBox={`${-R - 4} ${-R - 4} ${R * 2 + 8} ${R * 2 + 8}`}
      className={styles.dial}
      onClick={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = r.top + r.height / 2 - e.clientY;
        const deg = ((Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 15) * 15) % 360 + 360) % 360;
        onPick(deg);
      }}
    >
      <circle r={R} className={styles.dialRing} />
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        return <line key={i} x1={Math.cos(a) * (R - 5)} y1={-Math.sin(a) * (R - 5)} x2={Math.cos(a) * R} y2={-Math.sin(a) * R} className={styles.dialTick} />;
      })}
      <circle r={5} fill="rgba(255,255,255,.08)" />
      <g transform={`rotate(${-angle})`}>
        <line x2={R - 8} stroke={color} strokeWidth={3} strokeLinecap="round" strokeDasharray={value === null ? '3 5' : undefined} />
        <circle cx={R - 8} r={4} fill={color} />
      </g>
    </svg>
  );
}
