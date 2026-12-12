'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Brain, Cpu, Database, Eraser, Gauge, History, PenTool, PlugZap, ScanEye, Sparkles } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { admin } from '@/lib/api';
import { sigLabel } from '@/lib/labels';
import { parseSignature } from '@/lib/planner/signature';
import type { Limb, Shape } from '@/lib/types';
import type { Dir8 } from '@/lib/planner/signature';
import { ROUTES, isRouteId } from '@/lib/wall';
import { useStore } from '@/hooks/useStore';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import { HoldGlyph, LimbGlyph } from '@/components/ui/Glyphs';
import styles from './Admin.module.css';

type Health = Awaited<ReturnType<typeof admin.health>>;

export function DemoPanel() {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const { state: s, busy, error, mutate } = useStore();
  const top = s?.entries[0];
  const [health, setHealth] = useState<Health | null>(null);
  const [checking, setChecking] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const check = async () => {
    setChecking(true);
    setHealth(null);
    try { setHealth(await admin.health()); }
    catch { setToast(t('common.requestError')); }
    finally { setChecking(false); }
  };

  if (!s) return <main className={styles.wrap} role="status">
    {error ? <button className={ui.btn} onClick={() => void mutate(admin.snapshot)}>{t('common.requestError')} {t('common.retry')}</button> : t('common.loading')}
  </main>;

  const fear = s.personal.fear;
  const mobility = s.personal.mobility;
  const reach = Object.entries(s.personal.reachMult);
  const grip = Object.entries(s.personal.gripMult) as [Shape, number][];

  return (
    <div className={styles.page}>
      <TopBar>
        <span className={`${ui.badge} ${ui.badgeAmber}`}>{t('demo.admin')}</span>
        <Link href="/admin/annotate" className={ui.pill}>
          <PenTool size={14} /> {t('demo.annotateLink')}
        </Link>
      </TopBar>

      <main className={styles.wrap}>
        <header className={styles.head}>
          <div>
            <h1 className="display">{t('demo.title')}</h1>
            <p>{t('demo.subtitle')}</p>
          </div>
          <span className={`${ui.badge} ${styles.storageBadge}`}>
            <Sparkles size={12} /> {s.storage === 'local' ? t('demo.localRecord') : t('demo.neo4j')}
          </span>
        </header>

        {error && <p role="alert">{t('common.requestError')}</p>}
        <div className={styles.grid}>
          {/* memory */}
          <section className={`${styles.card} ${styles.span2} ${styles.memoryCard}`}>
            <h2>
              <History size={16} /> {t('demo.memory')}
            </h2>
            <div className={styles.memoryBody}>
              <div className={styles.bigStat}>
                <span className="display">{s.attempts.length}</span>
                <small>{t('demo.attempts')}</small>
              </div>
              <div className={styles.topSig}>
                <small>{t('demo.topMemory')}</small>
                {top ? (
                  <>
                    <strong>
                      <LimbGlyph limb={parseSignature(top.signature).limb} dir={parseSignature(top.signature).dir} size={22} />
                      {sigLabel(top.signature, t)}
                    </strong>
                    <span className={styles.metaRow}>
                      <b className="mono">{t('demo.stuckTimes', { n: top.times })}</b>
                      {top.mode && <span className={`${ui.badge} ${ui.badgeLime}`}>{t(`memory.${top.mode}`)}</span>}
                      <span className={ui.badge}>{t('demo.sends', { n: s.sends })}</span>
                    </span>
                  </>
                ) : (
                  <strong className={styles.muted}>{t('demo.noMemory')}</strong>
                )}
              </div>
              <div className={styles.memoryActions}>
                <button
                  type="button"
                  className={`${ui.btn} ${ui.btnLime}`}
                  disabled={busy}
                  onClick={async () => {
                    if (await mutate(admin.preset)) setToast(t('demo.presetDone'));
                  }}
                >
                  <Sparkles size={16} /> {t('demo.preset')}
                </button>
                <small>{t('demo.presetHint')}</small>
                <div className={styles.row}>
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnDanger}`}
                    disabled={busy}
                    onClick={async () => {
                      if (await mutate(admin.reset)) setToast(t('demo.resetDone'));
                    }}
                  >
                    <Eraser size={15} /> {t('demo.reset')}
                  </button>
                  <Link href="/route/coral?h=162&ape=1.00&mob=normal&g=stable&mode=skip" className={`${ui.btn} ${ui.btnGhost}`}>
                    {t('demo.openReader')} <ArrowRight size={15} />
                  </Link>
                </div>
              </div>
            </div>
          </section>

          {/* engine + agent */}
          <section className={styles.card}>
            <h2>
              <Cpu size={16} /> {t('demo.engine')}
            </h2>
            <div className={styles.toggle}>
              {(['neo4j', 'ts'] as const).map((e) => (
                <button key={e} type="button" className={s.demo.engine === e ? styles.toggleOn : ''} disabled={busy} onClick={() => void mutate(() => admin.setDemo({ engine: e }))} aria-pressed={s.demo.engine === e}>
                  <Database size={14} /> {t(e === 'neo4j' ? 'demo.engineNeo4j' : 'demo.engineTs')}
                </button>
              ))}
            </div>
            <h2 className={styles.h2Gap}>
              <Brain size={16} /> {t('demo.agentMode')}
            </h2>
            <div className={styles.toggle}>
              {(['llm', 'local'] as const).map((m) => (
                <button key={m} type="button" className={s.demo.agentMode === m ? styles.toggleOn : ''} disabled={busy || s.requiresModel} onClick={() => void mutate(() => admin.setDemo({ agentMode: m }))} aria-pressed={s.demo.agentMode === m}>
                  {m === 'llm' ? t('demo.llm') : t('demo.local')}
                </button>
              ))}
            </div>
            {s.requiresModel && <p>{s.agentProvider ? t('demo.required') : t('agent.llm_not_configured')}</p>}
          </section>

          {/* health */}
          <section className={styles.card}>
            <h2>
              <PlugZap size={16} /> {t('demo.health')}
            </h2>
            <ul className={styles.health}>
              {(['neo4j', 'agent', 'vision'] as const).map((k) => {
                const h = health?.[k];
                return (
                  <li key={k}>
                    <span className={`${styles.led} ${h ? (h.ok ? styles.ledOk : styles.ledNg) : checking ? styles.ledWait : ''}`} />
                    {k === 'neo4j' ? <Database size={14} /> : k === 'agent' ? <Brain size={14} /> : <ScanEye size={14} />}
                    <span>{k === 'agent' ? t('demo.model') : t(`demo.${k}`)}</span>
                    <span className={`mono ${styles.ms}`}>{h ? (h.ok ? t('demo.ms', { ms: h.ms }) : t('demo.ng')) : '—'}</span>
                  </li>
                );
              })}
            </ul>
            <button type="button" className={`${ui.btn} ${ui.btnGhost} ${styles.full}`} onClick={() => void check()} disabled={checking}>
              {checking ? t('demo.checking') : t('demo.check')}
            </button>
          </section>

          {/* personal */}
          <section className={styles.card}>
            <h2>
              <Gauge size={16} /> {t('demo.personal')}
            </h2>
            <Meter label={t('demo.fear')} value={fear} min={0.5} max={2} />
            <Meter label={t('demo.mobility')} value={mobility} min={0.8} max={1.2} />
            <div className={styles.chipsBlock}>
              <small>{t('demo.reachMult')}</small>
              <div className={styles.chips}>
                {reach.length ? (
                  reach.map(([k, v]) => {
                    const [limb, dir] = k.split(':');
                    return (
                      <span key={k} className={styles.chip}>
                        <LimbGlyph limb={limb as Limb} dir={dir as Dir8} size={16} /> <b className="mono">×{v.toFixed(2)}</b>
                      </span>
                    );
                  })
                ) : (
                  <span className={styles.muted}>—</span>
                )}
              </div>
            </div>
            <div className={styles.chipsBlock}>
              <small>{t('demo.gripMult')}</small>
              <div className={styles.chips}>
                {grip.length ? (
                  grip.map(([k, v]) => (
                    <span key={k} className={styles.chip}>
                      <HoldGlyph type={k} size={14} /> {t(`holdType.${k}`)} <b className="mono">×{v.toFixed(2)}</b>
                    </span>
                  ))
                ) : (
                  <span className={styles.muted}>—</span>
                )}
              </div>
            </div>
          </section>

          {/* attempts */}
          <section className={`${styles.card} ${styles.span3}`}>
            <h2>
              <History size={16} /> {t('demo.attempts')}
            </h2>
            {s.attempts.length === 0 ? (
              <p className={styles.empty}>{t('demo.empty')}</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('demo.colRoute')}</th>
                      <th>{t('demo.colHeight')}</th>
                      <th>{t('demo.colStep')}</th>
                      <th>{t('demo.colMove')}</th>
                      <th>{t('demo.colReason')}</th>
                      <th>{t('demo.colTime')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...s.attempts].reverse().map((a) => (
                      <tr key={a.id}>
                        <td>
                          <span className={ui.dot} style={{ background: isRouteId(a.routeId) ? ROUTES[a.routeId].color : '#888' }} /> {isRouteId(a.routeId) ? ROUTES[a.routeId].name[locale] : a.routeId}
                        </td>
                        <td className="mono">{a.heightCm} cm</td>
                        <td className="mono">
                          {String(a.step).padStart(2, '0')} · {a.holdId}
                        </td>
                        <td>{sigLabel(a.signature, t)}</td>
                        <td>
                          <span className={`${ui.badge} ${ui.badgeRed}`}>{t(`stuck.${a.reason}`)}</span>
                        </td>
                        <td className="mono">{new Date(a.at).toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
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

function Meter({ label, value, min, max }: { label: string; value: number; min: number; max: number }) {
  const k = Math.max(0, Math.min(1, (value - min) / (max - min)));
  return (
    <div className={styles.meter}>
      <span>{label}</span>
      <span className={styles.meterBar}>
        <i style={{ width: `${k * 100}%` }} />
      </span>
      <b className="mono">{value.toFixed(2)}</b>
    </div>
  );
}
