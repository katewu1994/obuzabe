import { runAgent } from '@/lib/agent/run';
import { agentSchema } from '@/lib/contracts';
import { endpoint, json, noStore } from '@/lib/server/http';
import { acquire, Budget, RequestError } from '@/lib/server/limits';
import type { AgentEvent } from '@/lib/types';

export const runtime = 'nodejs';
export const POST = endpoint(async req => {
  const started = performance.now();
  const input = await json(req, agentSchema);
  acquire('plan');
  const cancel = new AbortController();
  const budget = new Budget(AbortSignal.any([req.signal, cancel.signal]), 'agent');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: AgentEvent) => {
        if (!budget.signal.aborted) controller.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n'));
      };
      // Include waiting for memory, graph work and every model call in one
      // wall-clock budget. A stalled upstream must not hold the SSE stream open.
      const deadline = setTimeout(() => {
        if (cancel.signal.aborted) return;
        emit({ type: 'error', message: 'llm_timeout', requests: budget.used });
        cancel.abort();
        controller.close();
      }, Math.max(0, 29500 - (performance.now() - started)));
      void runAgent(input, budget, emit, started).catch(error => {
        if (budget.signal.aborted) return;
        if (error instanceof RequestError && error.message.startsWith('llm_')) {
          emit({ type: 'error', message: error.message, retryAfter: error.retryAfter, requests: budget.used });
          return;
        }
        console.error('obuzabe planning failed', budget.used);
        emit({ type: 'error', message: 'planning_failed', requests: budget.used });
      }).finally(() => {
        clearTimeout(deadline);
        if (!cancel.signal.aborted) controller.close();
      });
    },
    cancel() { cancel.abort(); },
  });
  return new Response(stream, { headers: {
    ...noStore, 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no',
  } });
});
