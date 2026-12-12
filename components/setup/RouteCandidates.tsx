'use client';

import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CandidateHold, RouteCandidate } from '@/lib/vision/candidates';
import { VIVID } from '@/lib/wall';
import styles from './SetupFlow.module.css';

const radius = (h: CandidateHold, scale: number) => Math.max(h.w, h.h) * scale / 2 + (h.route ? 6 : 2);

export function useRouteCandidates(candidates: RouteCandidate[], height: number, scale: number, onSelect: () => void) {
  const [active, setActive] = useState<RouteCandidate | null>(null);
  const [visible, setVisible] = useState(true);
  function select(candidate: RouteCandidate) {
    onSelect();
    setActive(active === candidate ? null : candidate);
    setVisible(true);
  }
  const clear = () => setActive(null);
  const toggle = () => { clear(); setVisible(!visible); };
  const y = (value: number) => (height - value) * scale;
  let focus;
  let tagScale = 1;
  if (active) {
    const xs = active.holds.flatMap(h => [(h.center.x - h.w) * scale, (h.center.x + h.w) * scale]);
    const ys = active.holds.flatMap(h => [y(h.center.y - h.h), y(h.center.y + h.h)]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    tagScale = Math.max(w, h, 160) / 400;
    // Include the labels at their larger mobile size without shrinking a
    // wide route when the labels already fall inside its bounds.
    const start = active.start[0], top = active.finish.at(-1);
    if (start) xs.push(start.center.x * scale - radius(start, scale) - 55 * 1.5 * tagScale);
    if (top) xs.push(top.center.x * scale + radius(top, scale) + 42 * 1.5 * tagScale);
    focus = { x: Math.min(...xs) - 20, y: Math.min(...ys) - 20, w: Math.max(...xs) - Math.min(...xs) + 40, h: h + 40 };
  }
  return { candidates, active, select, clear, visible, toggle, focus, scale, y, tagScale };
}

type View = ReturnType<typeof useRouteCandidates>;
const swatch = (color: string) => Object.hasOwn(VIVID, color) ? VIVID[color] : VIVID.grey;

// One label per end, outside the pair. The rings identify both handholds.
function EndTag({ view, hold, start }: { view: View; hold: CandidateHold; start?: boolean }) {
  const { scale, y, tagScale } = view;
  const side = start ? -1 : 1;
  const x = hold.center.x * scale + side * radius(hold, scale);
  const width = start ? 49 : 36;
  const left = start ? -width - 6 : 6;
  return (
    <g transform={`translate(${x} ${y(hold.center.y)}) scale(${tagScale})`} pointerEvents="none"
      color={start ? 'var(--lime)' : 'var(--coral)'}>
      <g className={styles.endTag}>
        <line x2={side * 7} stroke="currentColor" strokeWidth={1.6} />
        <rect x={left} y={-9} width={width} height={18} rx={5} fill="currentColor" />
        <text x={left + width / 2} y={3.5} textAnchor="middle" fill="var(--bg)" fontFamily="var(--font-mono)"
          fontSize={10.5} fontWeight={900}>{start ? 'START?' : 'TOP?'}</text>
      </g>
    </g>
  );
}

export function CandidateLines({ view }: { view: View }) {
  const { visible, active, scale, y } = view;
  if (!visible) return null;
  return view.candidates.map((candidate, i) => {
    if (active && active !== candidate) return null;
    const points = candidate.path.map(h => [h.center.x * scale, y(h.center.y)].join(',')).join(' ');
    const { start, finish } = candidate;
    const top = finish.at(-1);
    return (
      <g key={i} className={styles.trail} color={swatch(candidate.color)} onClick={() => view.select(candidate)}>
        <polyline points={points} stroke="transparent" fill="none" strokeWidth={10} />
        <polyline points={points} className={`${styles.trailLine} ${styles.suggestionLine}`} />
        {candidate.holds.map(h => {
          const accent = start.includes(h) ? 'var(--lime)' : finish.includes(h) ? 'var(--coral)' : null;
          return (
            <circle key={h.id} cx={h.center.x * scale} cy={y(h.center.y)} r={radius(h, scale)}
              stroke={active && accent ? accent : 'currentColor'} strokeWidth={accent ? 3.4 : active ? 2.5 : 1.6}
              strokeDasharray={candidate.path.includes(h) || (active && accent) ? undefined : '3 2'}
              fill="currentColor" fillOpacity={active ? 0.28 : 0.10} />
          );
        })}
        {active && start[0] && <EndTag view={view} hold={start[0]} start />}
        {active && top && <EndTag view={view} hold={top} />}
      </g>
    );
  });
}

export function CandidateList({ view, showIds = false }: { view: View; showIds?: boolean }) {
  const t = useTranslations('candidates');
  const setup = useTranslations('setup');
  const { candidates, active, visible } = view;
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    if (active) list.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  function describe(holds: CandidateHold[]) {
    if (!holds.length) return t('unknown');
    return showIds ? holds.map(h => h.id).join(' + ') : setup('holds', { n: holds.length });
  }
  function label(candidate: RouteCandidate) {
    const { color } = candidate;
    const name = Object.hasOwn(VIVID, color) ? t(`colors.${color}`) : t('other');
    const center = (r: RouteCandidate) => r.holds.reduce((sum, h) => sum + h.center.x, 0) / r.holds.length;
    const same = candidates.filter(c => c.color === color).sort((a, b) => center(a) - center(b));
    if (same.length === 1) return name;
    const index = same.indexOf(candidate);
    if (same.length > 3) return `${name} ${index + 1}`;
    const position = index === 0 ? 'left' : index === same.length - 1 ? 'right' : 'center';
    return t(position, { color: name });
  }
  if (!candidates.length) return <p className={styles.noCandidates}>{t('empty')}</p>;
  return (
    <section ref={list} className={styles.suggestions}>
      <div className={styles.suggestionHead}>
        <strong>{t('title', { count: candidates.length })}</strong>
        {active && <button type="button" onClick={view.clear}>{t('all')}</button>}
        <button type="button" onClick={view.toggle} aria-expanded={visible} aria-label={visible ? t('hide') : t('show')}>
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {visible && (
        <div className={styles.routes}>
          {candidates.map((candidate, i) => {
            const { color, holds, partial } = candidate;
            return (
              <button type="button" key={i} onClick={() => view.select(candidate)} aria-pressed={candidate === active}
                className={`${styles.routeCard} ${styles.suggestion} ${candidate === active ? styles.routeOn : ''}`}
                style={{ ['--rc' as string]: swatch(color) }}>
                <span className={styles.routeBlob} />
                <span className={styles.routeName}>{label(candidate)}</span>
                <span className={styles.routeMeta}>{setup('holds', { n: holds.length })}{partial && ` · ${t('partial')}`}</span>
              </button>
            );
          })}
        </div>
      )}
      {active && (
        <div className={styles.estimates} role="status">
          <span>{t('preview')}</span>
          <span><b>START</b> {describe(active.start)}</span>
          <span><b>TOP</b> {describe(active.finish)}</span>
        </div>
      )}
    </section>
  );
}
