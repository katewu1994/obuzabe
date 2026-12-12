'use client';

import { useEffect, useState } from 'react';
import { admin } from '@/lib/api';
import type { MemorySnapshot } from '@/lib/contracts';

/** The demo panel always displays the last server-confirmed state. */
export function useStore() {
  const [state, setState] = useState<MemorySnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    const refresh = () => {
      void admin.snapshot(controller.signal).then(s => {
        if (!controller.signal.aborted) {
          setState(s);
          setError(false);
        }
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    };
    if (!state) refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [busy, !!state]);

  async function mutate(operation: () => Promise<MemorySnapshot>) {
    if (busy) return false;
    setBusy(true);
    try {
      setState(await operation());
      setError(false);
      return true;
    } catch {
      setError(true);
      return false;
    } finally { setBusy(false); }
  }
  return { state, busy, error, mutate };
}
