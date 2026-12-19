'use client';

import { publicDemo } from '@/lib/publicDemo/client';
import { useCallback, useEffect, useId, useMemo, useState, useTransition, type SubmitEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Check, Dumbbell, GitCompareArrows, Hand, PartyPopper, Route as RouteIcon, SlidersHorizontal, Undo2 } from 'lucide-react';
import { Link, useRouter } from '@/i18n/navigation';
import { admin, contactTrace, postPreference, postSent, postStuck, type AgentRequest } from '@/lib/api';
import { bodyDims } from '@/lib/body/anthropometry';
import { moveShort, sigLabel } from '@/lib/labels';
import { GOALS, type Goal, type Mobility, type StuckReason } from '@/lib/types';
import { ROUTES, ROUTE_IDS, type RouteId } from '@/lib/wall';
import { useAgentRun } from '@/hooks/useAgentRun';
import { playbackStep, usePlayback } from '@/hooks/usePlayback';
import { preferenceSchema } from '@/lib/contracts';
import { WallStage } from '@/components/wall/WallStage';
import { WallScene } from '@/components/wall/WallScene';
import { FooterNote, TopBar, ui } from '@/components/ui/Chrome';
import { GlyphDefs } from '@/components/ui/Glyphs';
import { AgentTrace } from './AgentTrace';
import { CandidateTabs, StepList } from './BetaPanel';
import { MemoryCard } from './MemoryCard';
import { PlaybackBar } from './PlaybackBar';
import { StuckDialog } from './StuckDialog';
import styles from './Reader.module.css';

export function RouteReader({ routeId }: { routeId: RouteId }) {
  const search = useSearchParams();
  const heightCm = clampInt(search.get('h'), 140, 200, 162);
  const ape = clampNum(search.get('ape'), 0.9, 1.1, 1);
  const mobility = (['stiff', 'normal', 'flexible'].includes(search.get('mob') ?? '') ? search.get('mob') : 'normal') as Mobility;
  const goals = (search.get('g') ?? 'stable').split(',').filter((g): g is Goal => (GOALS as readonly string[]).includes(g));
  const parsed = preferenceSchema.safeParse({ signature: search.get('sig'), mode: search.get('mode') });
  const req: AgentRequest = {
    routeId, heightCm, ape, mobility, goals, choice: !publicDemo && parsed.success ? parsed.data : null,
    checkMemory: !publicDemo && !parsed.success && search.get('mode') !== 'skip',
  };
  // Each route/profile/choice owns its result, dismissal and playback state.
  return <Reading key={JSON.stringify(req)} req={req} />;
}

const modelErrors = ['llm_not_configured', 'llm_timeout', 'llm_rate_limited',
  'llm_auth_failed', 'llm_invalid_tool_output', 'llm_unavailable'] as const;

function RunFailure({ error, retryAfter, height, retry }: {
  error: string | null; retryAfter?: number; height: number; retry: () => void;
}) {
  const t = useTranslations();
  const [wait, setWait] = useState(retryAfter ?? 0);
  useEffect(() => {
    if (!retryAfter) return;
    const until = Date.now() + 1000 * retryAfter;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setWait(left);
      if (!left) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAfter]);
  const key = modelErrors.find(code => code === error);
  return <div className={`${styles.thinking} ${styles.failure}`} role="alert">
    {error === 'unreachable' ? t('reader.unreachable', { h: height }) : <>
      <span>{key ? t(`agent.${key}`) : t('common.requestError')}</span>
      <button type="button" onClick={retry} disabled={wait > 0}>{wait ? t('agent.wait', { seconds: wait }) : t('common.retry')}</button>
    </>}
  </div>;
}

function Reading({ req }: { req: AgentRequest }) {
  const t = useTranslations();
  const locale = useLocale() as 'ja' | 'en';
  const router = useRouter();
  const { routeId, heightCm, ape, mobility, goals, choice } = req;
  const route = ROUTES[routeId];
  const [dismissed, setDismissed] = useState(false);
  const [choosing, startChoice] = useTransition();
  const [memoryFailed, setMemoryFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const confirmationId = useId();
  const [saved, setSaved] = useState<{ id: string; times: number; hold: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const run = useAgentRun(req, attempt);
  const pending = !dismissed && run.status === 'done' ? run.memory : undefined;
  const recommended = run.betas[0];
  const matches = pending ? recommended?.steps.filter(s =>
    s.index > 0 && s.signature && pending.steps.includes(s.index)) : undefined;
  const promptOpen = !!matches?.length;
  const [betaId, setBetaId] = useState<string | null>(null);
  const beta = run.betas.find((b) => b.betaId === betaId) ?? run.betas[0] ?? null;
  const practiceOption = run.betas.findIndex(b => b.metrics.practiceHits.length > 0);
  const repeat = run.candidates.find(c => c.repeat);
  const [replaying, setReplaying] = useState(false);

  const practiceSteps = useMemo(() => beta?.metrics.practiceHits ?? [], [beta]);
  const [loopOn, setLoopOn] = useState(false);
  const pb = usePlayback(route, beta, { loop: loopOn && practiceSteps.length ? practiceSteps : undefined });
  const dims = useMemo(() => bodyDims(heightCm, ape), [heightCm, ape]);

  // auto-play once the agent lands the beta
  useEffect(() => {
    if (replaying && repeat?.repeat && beta?.betaId === repeat.betaId) {
      pb.pause();
      pb.goto(repeat.repeat.index, false);
    } else if (run.status === 'done' && beta && !promptOpen) {
      const id = setTimeout(() => pb.play(), 700);
      return () => clearTimeout(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.status, beta?.betaId, promptOpen, replaying]);

  // keyboard: ← → space
  useEffect(() => {
    if (promptOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,dialog,[role=dialog]') || (e.key === ' ' && target.closest('button'))) return;
      if (e.key === 'ArrowRight') pb.next();
      else if (e.key === 'ArrowLeft') pb.prev();
      else if (e.key === ' ') {
        e.preventDefault();
        pb.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const [stuckOpen, setStuckOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'party' } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(id);
  }, [toast]);

  const st = beta && playbackStep(beta, pb.step);
  const stHold = st?.to ? route.holds.find((h) => h.id === st.to) : null;

  const onStuck = useCallback(
    async (reason: StuckReason) => {
      if (saving || !beta || !st?.signature || st.index <= 0 || !st.movingLimb || !stHold) return;
      setSaving(true);
      setStuckOpen(false);
      pb.pause();
      try {
        const { id, times } = await postStuck({ routeId, heightCm, step: st.index, signature: st.signature,
          holdId: stHold.id, reason, trace: contactTrace(beta, mobility, st.index) });
        setSaved({ id, times, hold: stHold.id });
      } catch { setToast({ text: t('common.requestError'), kind: 'ok' }); }
      finally { setSaving(false); }
    },
    [beta, st, stHold, routeId, heightCm, mobility, pb, t, saving],
  );

  const undoStuck = async () => {
    if (!saved || saving) return;
    setSaving(true);
    try {
      await admin.undoStuck(saved.id);
      setSaved(null);
      setToast({ text: t('stuck.undone'), kind: 'ok' });
    } catch { setToast({ text: t('common.requestError'), kind: 'ok' }); }
    finally { setSaving(false); }
  };

  const onSent = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!beta || saving) return;
    const form = event.currentTarget;
    const confirmed = new FormData(form).has('followed');
    setSaving(true);
    try {
      await postSent(routeId, heightCm, [], confirmed ? contactTrace(beta, mobility) : undefined);
      form.reset();
      setToast({ text: t(confirmed ? 'beta.learnedToast' : 'beta.sentToast'), kind: 'party' });
    } catch { setToast({ text: t('common.requestError'), kind: 'ok' }); }
    finally { setSaving(false); }
  };

  const query = (extra: Record<string, string> = {}) => new URLSearchParams({ h: String(heightCm), ape: ape.toFixed(2), mob: mobility, g: goals.join(','), ...extra }).toString();
  const chip = st?.movingLimb && stHold ? { text: moveShort(st, stHold, t) } : null;
  const practiceHolds = useMemo(() => (beta ? beta.steps.filter((s) => s.matches?.mode === 'practice').map((s) => s.to!) : []), [beta]);

  return (
    <div className={styles.shell}>
      <GlyphDefs />
      <TopBar showHistory={!publicDemo}>
        <nav className={styles.routeSwitch} aria-label={t('reader.routes')}>
          {ROUTE_IDS.map((id) => (
            <Link key={id} href={`/route/${id}?${query()}`} className={`${styles.rsItem} ${id === routeId ? styles.rsOn : ''}`} style={{ ['--rc' as string]: ROUTES[id].color }}>
              <span className={ui.dot} style={{ background: ROUTES[id].color }} />
              {ROUTES[id].name[locale]}
            </Link>
          ))}
        </nav>
        <Link href="/" className={`${ui.pill} ${ui.pillStrong}`} title={t('reader.editBody')}>
          <SlidersHorizontal size={14} className={styles.heightIcon} />
          <span className="mono">{heightCm} cm</span>
          <span className={`${styles.pillSep} ${styles.hideNarrow}`} />
          <span className={styles.hideNarrow}>{t(`mobility.${mobility}`)}</span>
        </Link>
        <Link href={`/route/${routeId}/compare?h1=${heightCm}&h2=${heightCm <= 171 ? 180 : 162}&ape=${ape.toFixed(2)}`} className={ui.pill} aria-label={t('reader.compare')}>
          <GitCompareArrows size={14} /> <span className={styles.hideNarrow}>{t('reader.compare')}</span>
        </Link>
      </TopBar>

      <main className={styles.main}>
        <section className={styles.stageCol}>
          <WallStage ariaLabel={t('stage.wallLabel')}
            playbackOverlay={
              <>
                <div className={styles.routeHud}>
                  <span className={styles.hudBlob} style={{ background: route.color }} />
                  <div>
                    <h1 className="display">{route.name[locale]}</h1>
                    <div className={styles.hudMeta}>
                      {route.grade && <span className="mono">{route.grade}</span>}
                      <span className={`${ui.badge} ${ui.badgeLime}`}>
                        <Check size={11} /> {t('vision.preAnalyzed')}
                      </span>
                    </div>
                  </div>
                </div>
                {choice && (
                  <div className={`${styles.modeHud} ${choice.mode === 'practice' ? styles.modePractice : styles.modeAvoid}`}>
                    {choice.mode === 'practice' ? <Dumbbell size={15} /> : <RouteIcon size={15} />}
                    <span>
                      <strong>{t(`memory.${choice.mode}`)}</strong> · {sigLabel(choice.signature, t)}
                    </span>
                    {beta && (
                      <b className="mono">
                        {choice.mode === 'practice'
                          ? beta.metrics.practiceHits.length
                            ? t('reader.hits', { n: beta.metrics.practiceHits.length })
                            : practiceOption >= 0
                              ? t('reader.practiceOption', { beta: String.fromCharCode(65 + practiceOption) })
                              : t('reader.noSimilar')
                          : t('reader.hits', { n: beta.metrics.avoidHits.length })}
                      </b>
                    )}
                  </div>
                )}
                {!beta && run.status === 'running' && (
                  <div className={styles.thinking}>
                    <span className={styles.thinkBar} />
                    {t('reader.reading')}
                  </div>
                )}
                {run.status === 'error' && <RunFailure error={run.error} height={heightCm}
                  retryAfter={run.retryAfter} retry={() => setAttempt(i => i + 1)} />}
                {beta && (
                  <PlaybackBar
                    beta={beta}
                    step={pb.step}
                    t={pb.t}
                    playing={pb.playing}
                    onToggle={pb.toggle}
                    onPrev={pb.prev}
                    onNext={pb.next}
                    onSeek={(i) => pb.goto(i)}
                    loop={{ available: practiceSteps.length > 0, on: loopOn, toggle: () => setLoopOn((v) => !v) }}
                  />
                )}
              </>
            }
          >
            <WallScene
              route={route}
              routeColors={ROUTE_IDS.map((r) => ROUTES[r].color)}
              beta={beta}
              step={pb.step}
              frame={pb.frame}
              dims={dims}
              chip={chip}
              practiceHolds={practiceHolds}
            />
          </WallStage>
        </section>

        <aside className={styles.side}>
          <AgentTrace run={run} beta={beta} />
          <section className={styles.betaCard}>
            <header className={styles.betaHead}>
              <h2>{t('beta.title')}</h2>
              {run.candidates.length > 0 && <CandidateTabs items={run.candidates} active={beta?.betaId ?? null}
                onPick={id => { setReplaying(false); setBetaId(id); }} />}
              {repeat?.repeat && <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={() => {
                setBetaId(repeat.betaId);
                setReplaying(true);
                if (beta?.betaId === repeat.betaId) {
                  pb.pause();
                  pb.goto(repeat.repeat!.index, false);
                }
              }}>{t('beta.repeat', repeat.repeat)}</button>}
            </header>
            {beta ? (
              <StepList route={route} beta={beta} current={pb.step} notes={run.notes} onPick={(i) => pb.goto(i)} />
            ) : (
              <div className={styles.skeletonList}>
                {Array.from({ length: 6 }, (_, i) => (
                  <span key={i} style={{ animationDelay: `${i * 0.08}s` }} />
                ))}
              </div>
            )}
          </section>
          {!publicDemo && <form action="/api/sent" method="post" onSubmit={onSent} className={styles.actions}>
            {saved && (
              <div className={styles.savedAttempt}>
                <span role="status">{t('stuck.saved', { hold: saved.hold, times: saved.times })}</span>
                <button type="button" disabled={saving} onClick={undoStuck}>
                  <Undo2 size={15} /> {t('stuck.undo')}
                </button>
              </div>
            )}
            {beta && <label key={beta.betaId} className={styles.confirmSend} htmlFor={confirmationId}>
              <input id={confirmationId} type="checkbox" name="followed" disabled={saving} autoComplete="off" />
              {t('beta.followed', { beta: String.fromCharCode(65 + run.betas.indexOf(beta)) })}
            </label>}
            <button type="button" className={`${ui.btn} ${ui.btnDanger}`} disabled={saving || pb.step <= 0 || !st?.movingLimb} onClick={() => { pb.pause(); setStuckOpen(true); }}>
              <Hand size={17} /> {t('stuck.button')}
            </button>
            <button type="submit" className={`${ui.btn} ${ui.btnLime}`} disabled={saving || !beta}>
              <PartyPopper size={17} /> {t('beta.sent')}
            </button>
          </form>}
        </aside>
      </main>
      <FooterNote />

      {pending && promptOpen && (
        <MemoryCard
          entry={pending.entry}
          routeId={routeId}
          beta={recommended}
          dims={dims}
          steps={matches}
          saving={choosing}
          error={memoryFailed}
          onChoose={(mode) => {
            const { signature } = pending.entry;
            setMemoryFailed(false);
            startChoice(async () => {
              try {
                await postPreference(signature, mode);
                router.replace(`/route/${routeId}?${query({ sig: signature, mode })}`, { scroll: false });
              } catch { setMemoryFailed(true); }
            });
          }}
          onSkip={() => setDismissed(true)}
        />
      )}
      {stuckOpen && st?.signature && <StuckDialog step={st.index} signature={st.signature} onPick={onStuck} onClose={() => setStuckOpen(false)} />}
      {toast && (
        <div className={`${styles.toast} ${toast.kind === 'party' ? styles.toastParty : ''}`} role="status">
          {toast.kind === 'party' && <Confetti />}
          {toast.text}
        </div>
      )}
    </div>
  );
}

function Confetti() {
  const colors = ['#c8ef6b', '#f08a5d', '#8db7d8', '#b8b3ec', '#ffd36e'];
  return (
    <span className={styles.confetti} aria-hidden>
      {Array.from({ length: 18 }, (_, i) => (
        <i key={i} style={{ background: colors[i % colors.length], ['--dx' as string]: `${(i - 9) * 14}px`, ['--rot' as string]: `${i * 47}deg`, animationDelay: `${(i % 6) * 0.03}s` }} />
      ))}
    </span>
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
