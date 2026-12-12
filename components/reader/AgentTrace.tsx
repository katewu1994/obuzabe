'use client';

import { publicDemo } from '@/lib/publicDemo/client';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertTriangle, BookOpen, Brain, CheckCircle2, ChevronDown, GitCompareArrows, Layers, Route as RouteIcon, Sparkles, Zap, CircleCheck } from 'lucide-react';
import type { AgentRun } from '@/hooks/useAgentRun';
import type { Beta } from '@/lib/types';
import styles from './Reader.module.css';

const ICON: Record<string, React.ReactNode> = {
  get_climber_memory: <Brain size={14} />,
  ensure_profile: <Layers size={14} />,
  plan_betas: <RouteIcon size={14} />,
  compare_betas: <GitCompareArrows size={14} />,
  get_coaching: <BookOpen size={14} />,
  finalize: <CheckCircle2 size={14} />,
  get_route: <RouteIcon size={14} />,
};

/** Live agent trajectory (spec 11.2): one-line plans, tool calls, results, hints. */
export function AgentTrace({ run, beta }: { run: AgentRun; beta: Beta | null }) {
  const t = useTranslations('agent');
  const locale = useLocale() as 'ja' | 'en';
  const [open, setOpen] = useState(true);
  const list = useRef<HTMLOListElement>(null);
  const running = run.status === 'running';
  const sources = { nebius: 'Nebius', neo4j: 'Neo4j', server: t('server'), local: t('local') };
  const routeEngine = beta?.engine === 'neo4j' ? 'Neo4j' : 'TS';
  const strategy = beta?.policy === 'llm' ? 'Nebius' : t('local');

  useEffect(() => {
    if (run.status === 'done') {
      const id = setTimeout(() => setOpen(false), 1600);
      return () => clearTimeout(id);
    }
    if (running) setOpen(true);
  }, [run.status, running]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [run.trace.length]);

  return (
    <section className={`${styles.agent} ${running ? styles.agentRunning : ''}`}>
      <button type="button" className={`${styles.agentHead} ${beta?.motion ? styles.agentWithMotion : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={styles.agentOrb}>{running ? <span className={styles.orbPulse} /> : <Sparkles size={14} />}</span>
        <span className={styles.agentTitle}>
          <strong>{t('title')}</strong>
          <small>
            {running ? (publicDemo ? t('demoThinking') : t('thinking')) : run.status === 'done' ? t('summary', { requests: run.requests ?? 0, ms: ((run.timingMs ?? 0) / 1000).toFixed(1) }) : run.status === 'error' ? t('error') : '—'}
          </small>
        </span>
        {beta && !beta.motion && <span className={styles.agentTags}>
          <span className={`${styles.tag} ${beta.policy === 'local' ? styles.tagAmber : ''}`}>{t('strategy')} <b>{strategy}</b></span>
          <span className={styles.tag}>{t('route')} <b>{routeEngine}</b></span>
        </span>}
        <ChevronDown size={16} className={`${styles.chev} ${open ? styles.chevOpen : ''}`} />
        {beta?.motion && (
          <span className={styles.agentSources}>
            <span>{t('strategy')} <b>{strategy}</b></span>
            <span>{t('route')} <b>{routeEngine}</b></span>
            <span>{t('motion')} <b>Python</b></span>
          </span>
        )}
      </button>
      <div className={`${styles.agentBodyWrap} ${open ? styles.agentBodyOpen : ''}`}>
        <ol ref={list} className={styles.agentBody}>
          {publicDemo && run.status === 'done' && <li className={styles.tPlan}>{t('demoDone')}</li>}
          {run.trace.map((it, i) =>
            it.kind === 'plan' ? (
              <li key={i} className={styles.tPlan}>
                <span className={styles.tBullet} />
                {it.text[locale]}
              </li>
            ) : it.kind === 'fallback' ? (
              <li key={i} className={styles.tFallback}>
                <Zap size={13} />
                {it.scope === 'motion' ? t('motionFallback') : it.reason === 'local_record' ? t('localRecord') : (
                  <>{t('fallback', { scope: it.scope })} <code>{it.reason}</code></>
                )}
              </li>
            ) : (
              <li key={i} className={styles.tTool}>
                <div className={styles.tCall}>
                  <span className={styles.tIcon}>{ICON[it.name] ?? <Sparkles size={14} />}</span>
                  <code>{it.name}</code>
                  <span className={styles.executor} data-source={it.source}>{sources[it.source]}</span>
                  {it.result ? <CircleCheck size={13} className={styles.tDone} /> : running
                    ? <span className={styles.tSpin} /> : <AlertTriangle size={13} />}
                </div>
                {it.result && <div className={styles.tResult}>{it.result[locale]}</div>}
                {it.hints?.map((h) => (
                  <div key={h} className={styles.tHint}>
                    <AlertTriangle size={12} /> <code>{h}</code>
                  </div>
                ))}
              </li>
            ),
          )}
          {run.status === 'error' && run.requests !== undefined && <li>{t('stopped', { requests: run.requests })}</li>}
          {running && (
            <li className={styles.tSkeleton}>
              <span />
            </li>
          )}
        </ol>
      </div>
    </section>
  );
}
