'use client';

import { useEffect, useRef, useState } from 'react';
import { streamAgent, type AgentRequest } from '@/lib/api';
import type { AgentEvent, Beta, CandidateSummary, MemoryMatch, ToolSource } from '@/lib/types';

export type TraceItem =
  | { kind: 'plan'; text: { ja: string; en: string } }
  | { kind: 'tool'; name: string; source: ToolSource; args: unknown; result?: { ja: string; en: string }; hints?: string[] }
  | { kind: 'fallback'; scope: string; reason: string };

export type Notes = Record<string, Record<number, { ja: string; en: string; refs: string[] }>>;

export type AgentRun = {
  status: 'idle' | 'running' | 'done' | 'error';
  trace: TraceItem[];
  betas: Beta[];
  candidates: CandidateSummary[];
  notes: Notes;
  timingMs: number | null;
  error: string | null;
  requests?: number;
  retryAfter?: number;
  fallback: boolean;
  memory?: MemoryMatch;
};

const EMPTY: AgentRun = { status: 'idle', trace: [], betas: [], candidates: [], notes: {}, timingMs: null, error: null, fallback: false };

export function useAgentRun(req: AgentRequest | null, attempt = 0) {
  const [run, setRun] = useState<AgentRun>(EMPTY);
  const key = req ? JSON.stringify(req) : null;
  const latest = useRef(0);

  useEffect(() => {
    if (!req) { setRun(EMPTY); return; }
    const id = ++latest.current;
    const ctrl = new AbortController();
    setRun({ ...EMPTY, status: 'running' });
    const apply = (fn: (r: AgentRun) => AgentRun) => {
      if (!ctrl.signal.aborted && latest.current === id) setRun(fn);
    };
    (async () => {
      try {
        // A discarded mount (including Strict Mode's first pass) needs no plan.
        await Promise.resolve();
        if (ctrl.signal.aborted) return;
        for await (const ev of streamAgent(req, ctrl.signal)) apply((r) => reduce(r, ev));
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        apply((r) => ({ ...r, status: 'error', error: String(e) }));
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  return run;
}

function reduce(r: AgentRun, ev: AgentEvent): AgentRun {
  switch (ev.type) {
    case 'plan':
      return { ...r, trace: [...r.trace, { kind: 'plan', text: ev.text }] };
    case 'tool_call':
      return { ...r, trace: [...r.trace, { kind: 'tool', name: ev.name, source: ev.source, args: ev.args }] };
    case 'tool_result': {
      const trace = [...r.trace];
      for (let i = trace.length - 1; i >= 0; i--) {
        const it = trace[i];
        if (it.kind === 'tool' && it.name === ev.name && !it.result) {
          trace[i] = { ...it, source: ev.source, result: ev.summary, hints: ev.hints };
          break;
        }
      }
      return { ...r, trace };
    }
    case 'fallback':
      return { ...r, fallback: true, trace: [...r.trace, { kind: 'fallback', scope: ev.scope, reason: ev.reason }] };
    case 'beta':
      return { ...r, betas: [ev.beta] };
    case 'candidates':
      return { ...r, candidates: ev.items, betas: ev.betas };
    case 'explanation': {
      const betaId = ev.refs[0];
      return { ...r, notes: { ...r.notes, [betaId]: { ...r.notes[betaId], [ev.stepIndex]: { ja: ev.ja, en: ev.en, refs: ev.refs.slice(1) } } } };
    }
    case 'done':
      return { ...r, status: 'done', timingMs: ev.timingMs, memory: ev.memory, requests: ev.requests };
    case 'error':
      return { ...r, status: 'error', error: ev.message, requests: ev.requests, retryAfter: ev.retryAfter };
  }
}
