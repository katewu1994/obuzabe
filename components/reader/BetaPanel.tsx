'use client';

import { useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertTriangle, Dumbbell, Flag, Footprints, Route as RouteIcon, Star } from 'lucide-react';
import { REACH_LIMIT } from '@/lib/planner/stability';
import { holdType, parseSignature } from '@/lib/planner/signature';
import { GRIP_TIPS } from '@/lib/agent/coach';
import { sigLabel } from '@/lib/labels';
import { LIMBS, type Beta, type CandidateSummary, type Limb, type RouteFile } from '@/lib/types';
import type { Notes } from '@/hooks/useAgentRun';
import { firstStep, playbackSteps } from '@/hooks/usePlayback';
import { HoldGlyph, LimbGlyph } from '@/components/ui/Glyphs';
import styles from './Reader.module.css';

const LETTER = ['A', 'B', 'C'];

export function CandidateTabs({ items, active, onPick }: { items: CandidateSummary[]; active: string | null; onPick: (id: string) => void }) {
  const t = useTranslations('beta');
  const recommended = items.findIndex((c) => c.recommended);
  const selected = items.findIndex((c) => c.betaId === active);
  const crux = items[selected]?.crux;
  return (
    <>
      <div className={styles.cands} role="tablist" aria-label={t('candidates')}>
        {items.map((c, i) => {
          const on = c.betaId === active;
          return (
            <button key={c.betaId} type="button" role="tab" aria-selected={on} className={`${styles.cand} ${on ? styles.candOn : ''}`} onClick={() => onPick(c.betaId)}>
              <span className={`display ${styles.candLetter}`}>{LETTER[i]}</span>
              <span className={styles.candStats}>
                <span>
                  <b className="mono">{c.steps}</b> {t('moves')}
                </span>
                <span className={styles.reachBar} title={t('maxReach')}>
                  <i style={{ width: `${Math.min(100, c.maxReach * 100)}%`, background: c.maxReach > REACH_LIMIT ? 'var(--amber)' : 'var(--lime)' }} />
                </span>
              </span>
              {c.recommended && <Star size={12} className={styles.candStar} fill="currentColor" />}
            </button>
          );
        })}
      </div>
      {(recommended >= 0 || crux) && (
        <div className={styles.candidateGuide}>
          {recommended >= 0 && <strong>{t('stabilityPick', { beta: LETTER[recommended] })}</strong>}
          {crux && (
            <span aria-live="polite" aria-atomic="true">
              {crux.index > 0
                ? t('cruxMove', { beta: LETTER[selected], n: crux.index })
                : t('cruxEntry', { beta: LETTER[selected] })}
              {' · '}{t(`cruxFactor.${crux.factor}`)}
              <br />
              {t('demandingMoves', { count: items[selected].demandingMoves })}
            </span>
          )}
        </div>
      )}
    </>
  );
}

function SupportLoads({ loads, moving }: { loads: readonly number[]; moving: Limb }) {
  const t = useTranslations();
  const shares = LIMBS.map((limb, i) => limb === moving ? 0 : loads[i]);
  const total = shares.reduce((sum, share) => sum + share, 0);
  if (!(total > 0)) return null;

  // Keep whole percentages at 100% without assigning rounding error to a free limb.
  const percentages = shares.map(share => Math.round(share * 100 / total));
  const largest = shares.indexOf(Math.max(...shares));
  percentages[largest] += 100 - percentages.reduce((sum, pct) => sum + pct, 0);

  return (
    <figure className={styles.support}>
      <figcaption>{t('beta.estimatedLoad', { limb: t(`limb.${moving}`).toLowerCase() })}</figcaption>
      <dl>
        {LIMBS.map((limb, i) => (
          <div key={limb}>
            <dt>{t(`limb.${limb}`)}</dt>
            <dd>
              {percentages[i]}%
              <span aria-hidden><i style={{ width: `${percentages[i]}%` }} /></span>
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

type StepListProps = {
  route: RouteFile;
  beta: Beta;
  current: number;
  notes: Notes;
  onPick: (i: number) => void;
};

export function StepList({ route, beta, current, notes, onPick }: StepListProps) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const refs = useRef<(HTMLLIElement | null)[]>([]);
  const listRef = useRef<HTMLOListElement>(null);
  const first = firstStep(beta);

  // keep the active step visible by scrolling the list only (never the page)
  useEffect(() => {
    const list = listRef.current;
    const el = refs.current[current - first];
    if (!list || !el || list.scrollHeight <= list.clientHeight) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < list.scrollTop + 8) list.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' });
    else if (bottom > list.scrollTop + list.clientHeight - 8) list.scrollTo({ top: bottom - list.clientHeight + 8, behavior: 'smooth' });
  }, [current, first]);

  return (
    <ol ref={listRef} className={styles.steps}>
      {playbackSteps(beta).map((st, row) => {
        const i = st.index;
        const on = i === current;
        const hold = st.to ? route.holds.find((h) => h.id === st.to)! : null;
        const type = hold ? holdType(hold) : null;
        const sig = st.signature ? parseSignature(st.signature) : null;
        const note = notes[beta.betaId]?.[st.index];
        const c = st.coordination;
        const top = hold?.isTop && st.movingLimb && i === beta.steps.length - 1;
        return (
          <li key={i} ref={(el) => { refs.current[row] = el; }} className={`${styles.step} ${on ? styles.stepOn : ''} ${i < current ? styles.stepPast : ''}`}>
            <button type="button" className={styles.stepRow} onClick={() => onPick(i)} aria-current={on}>
              <span className={`mono ${styles.stepIdx}`}>{i < 0 ? <Footprints size={13} /> : String(i).padStart(2, '0')}</span>
              <span className={styles.stepGlyph}>
                {st.movingLimb ? <LimbGlyph limb={st.movingLimb} dir={sig?.dir} size={26} /> : <Flag size={18} />}
              </span>
              <span className={styles.stepText}>
                {st.movingLimb && type ? (
                  <>
                    <span className={styles.stepMain}>
                      {t(`limb.${st.movingLimb}`)} <span className={styles.arrow}>→</span> {t(`holdType.${type}`)}
                    </span>
                    <span className={`mono ${styles.stepSub}`}>
                      {st.from ?? t('beta.mat')} → {st.to}
                    </span>
                  </>
                ) : (
                  <span className={styles.stepMain}>{t('beta.ground')}</span>
                )}
              </span>
              <span className={styles.stepBadges}>
                {i === 0 && <span className={styles.topTag}>{t('beta.startPose')}</span>}
                {st.isKey && <Star size={13} className={styles.keyStar} fill="currentColor" />}
                {st.matches?.mode === 'practice' && <Dumbbell size={13} className={styles.practiceIcon} />}
                {st.matches?.mode === 'avoid' && <RouteIcon size={13} className={styles.avoidIcon} />}
                {top && <span className={`${styles.topTag} mono`}>TOP</span>}
                {st.movingLimb && (
                  <span className={styles.reachMini} title={`${t('beta.reach')} ${st.reachRatio.toFixed(2)}`}>
                    <i style={{ height: `${Math.round(st.reachRatio * 100)}%`, background: st.reachRatio > REACH_LIMIT ? 'var(--amber)' : 'var(--lime)' }} />
                  </span>
                )}
              </span>
            </button>
            {on && (
              <div className={styles.stepNote}>
                {i === first ? (
                  <p className={styles.noteText}>{t('beta.groundNote', {
                    hands: [...new Set([st.after.holds.LH, st.after.holds.RH])].join(' / '),
                  })}</p>
                ) : i <= 0 ? (
                  <p className={styles.noteText}>{i === 0
                    ? t('beta.startNote', { left: String(st.after.holds.LF), right: String(st.after.holds.RF) })
                    : t('beta.entryNote', {
                      support: t(st.movingLimb === 'RF' ? 'limb.LF' : 'limb.RF').toLowerCase(),
                      hold: st.to!,
                    })}</p>
                ) : st.signature && type ? (
                  <>
                    <p className={styles.sigLine}>
                      <HoldGlyph type={type} size={16} color={route.color} /> {sigLabel(st.signature, t)}
                    </p>
                    <p className={styles.noteText}>{note ? note[locale] : GRIP_TIPS[type][locale]}</p>
                    <div className={styles.chips}>
                      <span className={styles.chip}>
                        <span className="mono">{st.reachRatio.toFixed(2)}</span> {t('beta.reach')}
                      </span>
                      {sig && !st.movingLimb?.endsWith('H') && (
                        <span className={styles.chip}>
                          <Footprints size={12} /> {t('beta.footMove')}
                        </span>
                      )}
                      {c && c.barnDoor >= 0.6 && (
                        <span className={`${styles.chip} ${styles.chipRed}`}>
                          <AlertTriangle size={12} /> {t('coord.barnDoor')}
                        </span>
                      )}
                      {c && c.lockOff >= 0.3 && (
                        <span className={`${styles.chip} ${styles.chipAmber}`}>
                          <AlertTriangle size={12} /> {t('coord.lockOff')}
                        </span>
                      )}
                      {c && c.stanceWidth > 2.5 && <span className={`${styles.chip} ${styles.chipAmber}`}>{t('coord.stance')}</span>}
                      {note?.refs.filter((r) => r.startsWith('tech:')).map((r) => (
                        <span key={r} className={`${styles.chip} ${styles.chipLime}`}>
                          {t(`technique.${r.slice(5)}`)}
                        </span>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>
            )}
            {on && st.motion && st.movingLimb && (
              <SupportLoads loads={st.motion.loads} moving={st.movingLimb} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
