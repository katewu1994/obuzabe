import { beforeEach, expect, it, vi } from 'vitest';
import { POST as admin } from '@/app/api/admin/route';
import { POST as agent } from '@/app/api/agent/route';
import { POST as stuck } from '@/app/api/stuck/route';
import { readEvents, type AgentRequest } from '@/lib/api';
import { Budget } from '@/lib/server/limits';
import * as planning from '@/lib/server/plan';
import { profile } from '@/lib/server/profiles';
import type { AgentEvent } from '@/lib/types';
import { isolatedDemo, post } from './local';

isolatedDemo();
const model = 'test-coach';
let minute = Date.now();
beforeEach(() => {
  // Isolate rolling quotas without changing the app's request caps.
  vi.spyOn(Date, 'now').mockReturnValue(minute += 61000);
  vi.stubEnv('AGENT_MODE', 'llm');
  vi.stubEnv('NEBIUS_API_KEY', 'dummy-key');
  vi.stubEnv('NEBIUS_MODEL', model);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected outbound request'));
});

async function read(options: Partial<AgentRequest> = {}, status: 'done' | 'error' = 'done') {
  const response = await agent(post({ routeId: 'coral', heightCm: 162, goals: ['stable'], ...options }));
  const events: AgentEvent[] = [];
  for await (const e of readEvents(response.body!)) events.push(e);
  expect(events.at(-1)?.type).toBe(status);
  if (status === 'error') expect(events.some(e => e.type === 'beta')).toBe(false);
  expect(JSON.stringify(events)).not.toMatch(/dummy-key|hidden output/);
  return events;
}

const toolCall = (name: string, args: unknown) => Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
  reasoning_content: 'hidden output',
  tool_calls: [{ type: 'function', id: 'call-' + name, function: { name, arguments: JSON.stringify(args) } }],
} }] });

function mockCoach({ replan = true, selected = 'A', weights = {} }: {
  replan?: boolean; selected?: string; weights?: Record<string, number>;
} = {}) {
  vi.mocked(fetch).mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const name = body.tools[0].function.name;
    if (name === 'set_weights') return toolCall(name, { weights });
    if (name === 'review_betas') return toolCall(name, { replan, weights: { strain: 5 } });
    const input = JSON.parse(body.messages.at(-1).content);
    const candidate = input.candidates.find((b: { betaId: string }) => b.betaId === selected);
    return toolCall(name, {
      selectedBetaId: selected,
      summary: { ja: '安定', en: 'Steady' },
      keyStepNotes: candidate?.keys.map(({ stepIndex }: { stepIndex: number }) =>
        ({ stepIndex, ja: '足で押す。', en: 'Push through the feet.' })) ?? [],
    });
  });
}

it('lets Nebius set costs, compare and replan, then select and explain a safe candidate', async () => {
  mockCoach({ weights: { lock: 1.7, strain: 2.25 } });
  const events = await read();
  const calls = vi.mocked(fetch).mock.calls;
  expect(calls).toHaveLength(3);
  const names = ['set_weights', 'review_betas', 'finalize'];
  const observations = calls.map(([url, init], i) => {
    expect(String(url)).toBe('https://api.tokenfactory.nebius.com/v1/chat/completions');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer dummy-key');
    expect(init?.redirect).toBe('error');
    const input = JSON.parse(String(init?.body));
    expect(input.model).toBe(model);
    expect(input.tools).toHaveLength(1);
    expect(input.tool_choice).toEqual({ type: 'function', function: { name: names[i] } });
    expect(String(init?.body)).not.toMatch(/dummy-key|hidden output|image_url|coral:162|heightCm|profileId|personal|attempts|signature|hipZ/);
    return JSON.parse(input.messages.at(-1).content);
  });
  expect(observations[0]).toMatchObject({ goals: ['stable'], weights: { lock: 1.6, strain: 2 } });
  expect(observations[1].current).toMatchObject({ lock: 1.7, strain: 2.25 });
  expect(observations[1].candidates.map((c: { betaId: string }) => c.betaId)).toEqual(['A', 'B', 'C']);
  expect(observations[1].hints.length).toBeGreaterThan(0);
  expect(observations[2].candidates[0].betaId).toBe('A');
  const trace = events.filter(e => e.type === 'tool_call');
  expect(trace.filter(e => e.source === 'nebius').map(e => e.name)).toEqual(names);
  const plans = trace.filter(e => e.name === 'plan_betas');
  expect(plans).toHaveLength(2);
  expect(plans[0]).toMatchObject({ source: 'server', args: { weights: { lock: 1.7 } } });
  expect(plans[1]).toMatchObject({ args: { weights: { strain: 3.375 } } });
  const beta = events.find(e => e.type === 'beta')!.beta;
  expect(beta).toMatchObject({ provider: 'nebius', policy: 'llm' });
  const notes = events.filter(e => e.type === 'explanation' && e.refs[0] === beta.betaId && e.en === 'Push through the feet.');
  expect(notes).toHaveLength(3);
  expect(events.at(-1)).toMatchObject({ requests: 3 });
});

it('honors the decision to stop after the first search even with a hint', async () => {
  mockCoach({ replan: false });
  const events = await read();
  const plans = events.filter(e => e.type === 'tool_result').filter(e => e.name === 'plan_betas');
  expect(plans).toHaveLength(1);
  expect(plans[0].hints?.length).toBeGreaterThan(0);
  expect(events.find(e => e.type === 'beta')!.beta.betaId).toContain(':r1:');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('places an eligible model-selected alternative first and binds its notes to its stable ID', async () => {
  vi.stubEnv('AGENT_MODE', 'local');
  const baseline = (await read()).find(e => e.type === 'beta')!.beta;
  // Equal risk by construction, independent of changes to the route fixture.
  const alternative = { ...baseline, betaId: 'synthetic-alternative' };
  vi.spyOn(planning, 'planner').mockReturnValue(async () => [baseline, alternative]);
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  mockCoach({ replan: false, selected: 'B' });
  const events = await read();
  expect(events.find(e => e.type === 'beta')!.beta.betaId).toBe(alternative.betaId);
  const candidates = events.find(e => e.type === 'candidates')!;
  expect(candidates.items).toMatchObject([
    { betaId: alternative.betaId, recommended: true }, { betaId: baseline.betaId, recommended: false },
  ]);
  const notes = events.filter(e => e.type === 'explanation').filter(e => e.en === 'Push through the feet.');
  expect(notes.length).toBeGreaterThan(0);
  expect(notes.every(e => e.refs[0] === alternative.betaId)).toBe(true);
});

it('keeps an under-extended alternative out of the final model choices', async () => {
  vi.stubEnv('AGENT_MODE', 'local');
  const baseline = (await read()).find(e => e.type === 'beta')!.beta;
  expect(baseline.metrics.armExtension).toBeGreaterThanOrEqual(.8);
  const alternative = { ...baseline, betaId: 'shorter-arms',
    metrics: { ...baseline.metrics, armExtension: .799 } };
  vi.spyOn(planning, 'planner').mockReturnValue(async () => [baseline, alternative]);
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  mockCoach({ replan: false, selected: 'B' });
  const rejected = await read({}, 'error');
  const request = JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)![1]?.body));
  const input = JSON.parse(request.messages.at(-1).content);
  expect(input.candidates.map((b: { betaId: string }) => b.betaId)).toEqual(['A']);
  expect(rejected.at(-1)).toMatchObject({ message: 'llm_invalid_tool_output', requests: 3 });
});

it('defers optional calls for an unresolved match, but a required run always uses sanitized observations', async () => {
  mockCoach();
  const signature = 'RF|up-left|<0.7|pocket';
  const recorded = await stuck(post({ routeId: 'ruby', heightCm: 162, reason: 'reach',
    step: 3, holdId: 'R04', signature }));
  expect(await recorded.json()).toMatchObject({ times: 1 });
  const gold = await read({ routeId: 'gold', checkMemory: true });
  expect(gold.at(-1)).toMatchObject({ requests: 0, memory: {
    entry: { signature, times: 1, routes: ['ruby'], lastStep: 3, lastHoldId: 'R04' }, steps: [3],
  } });
  const best = gold.find(e => e.type === 'beta')!.beta;
  expect(best.policy).toBe('local');
  expect(best.steps[3]).toMatchObject({ signature, to: 'G04' });
  expect(gold.find(e => e.type === 'candidates')!.betas[0]).toEqual(best);
  expect(gold.filter(e => e.type === 'explanation' && e.refs[0] === best.betaId)).toHaveLength(best.metrics.steps);
  expect(fetch).not.toHaveBeenCalled();

  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  const live = await read({ routeId: 'gold', checkMemory: true });
  expect(live.at(-1)).toMatchObject({ memory: { entry: { signature }, steps: [3] } });
  expect(live.find(e => e.type === 'beta')!.beta.policy).toBe('llm');
  expect(fetch).toHaveBeenCalled();
  for (const [, init] of vi.mocked(fetch).mock.calls) {
    expect(String(init?.body)).not.toMatch(/ruby|R04|up-left|heightCm|signature|personal|attempts|profileId/);
  }
  vi.mocked(fetch).mockClear();
  for (const options of [
    { routeId: 'gold', checkMemory: true, choice: { signature, mode: 'avoid' } },
    { routeId: 'gold', checkMemory: true, choice: { signature, mode: 'practice' } },
    { routeId: 'gold' }, { routeId: 'coral', checkMemory: true },
  ] as const) {
    const events = await read(options);
    expect(events.at(-1)).not.toHaveProperty('memory');
    expect(events.find(e => e.type === 'beta')!.beta.policy).toBe('llm');
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(vi.mocked(fetch).mock.calls.length).toBeLessThanOrEqual(3);
    vi.mocked(fetch).mockClear();
  }
});

it('ignores a remembered move found only in a secondary candidate', async () => {
  mockCoach();
  const signature = 'LH|up-right|<0.7|pinch';
  const recorded = await stuck(post({ routeId: 'gold', heightCm: 162, reason: 'fear', step: 7, holdId: 'G07', signature }));
  expect(await recorded.json()).toMatchObject({ times: 1 });
  const events = await read({ routeId: 'gold', checkMemory: true });
  const [, ...alternatives] = events.find(e => e.type === 'candidates')!.betas;
  expect(alternatives.some(b => b.steps.some(s => s.signature === signature))).toBe(true);
  expect(events.at(-1)).not.toHaveProperty('memory');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rejects a label outside the latest candidate set without retrying', async () => {
  mockCoach({ selected: 'X' });
  const events = await read();
  expect(events).toContainEqual({ type: 'fallback', scope: 'agent', reason: 'invalid_tool_output' });
  expect(events.find(e => e.type === 'beta')!.beta.policy).toBe('local');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('checks the configured model without inference and only exposes the provider name in the snapshot', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: [{ id: model }] }));
  const check = await admin(post({ action: 'health' }));
  expect(await check.json()).toMatchObject({ agent: { ok: true } });
  expect(check.headers.get('X-External-Requests')).toBe('1');
  expect(String(vi.mocked(fetch).mock.calls[0][0])).toBe('https://api.tokenfactory.nebius.com/v1/models');
  const snapshot = await (await admin(post({ action: 'snapshot' }))).json();
  expect(snapshot.agentProvider).toBe('nebius');
  expect(JSON.stringify(snapshot)).not.toContain('dummy-key');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps paid decisions off in local mode, for a scanner-only configuration or when the key is missing', async () => {
  vi.stubEnv('AGENT_MODE', 'local');
  expect((await read()).at(-1)).toMatchObject({ requests: 0 });
  vi.stubEnv('AGENT_MODE', 'llm');
  vi.stubEnv('NEBIUS_MODEL', '');
  vi.stubEnv('NEBIUS_VISION_MODEL', 'test-vision');
  expect((await read()).at(-1)).toMatchObject({ requests: 0 });
  vi.stubEnv('NEBIUS_MODEL', model);
  vi.stubEnv('NEBIUS_API_KEY', '  ');
  expect((await read()).at(-1)).toMatchObject({ requests: 0 });
  expect(fetch).not.toHaveBeenCalled();
});

it('requires real model calls despite a persisted local override, and fails closed without credentials', async () => {
  const saved = await admin(post({ action: 'settings', patch: { agentMode: 'local' } }));
  expect(saved.ok).toBe(true);
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  mockCoach();
  const events = await read();
  expect(events.find(e => e.type === 'beta')!.beta.policy).toBe('llm');
  expect(fetch).toHaveBeenCalledTimes(3);
  vi.stubEnv('NEBIUS_API_KEY', '');
  expect((await read({}, 'error')).at(-1)).toMatchObject({ message: 'llm_not_configured', requests: 0 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('rejects malformed or out-of-scope decisions immediately when online mode is mandatory', async () => {
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  vi.mocked(fetch).mockResolvedValueOnce(toolCall('set_weights', { weights: { strain: 2 }, hipZ: 2 }));
  expect((await read({}, 'error')).at(-1)).toMatchObject({ message: 'llm_invalid_tool_output', requests: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('reports timeouts in required mode without retries', async () => {
  await profile('coral', 162, 1);
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  vi.stubEnv('AGENT_TIMEOUT_MS', '100');
  vi.mocked(fetch).mockImplementation(async (_, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('hidden output')), { once: true });
  }));
  expect((await read({}, 'error')).at(-1)).toMatchObject({ message: 'llm_timeout', requests: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('reports an authentication failure in required mode and falls back only in optional mode', async () => {
  vi.mocked(fetch).mockImplementation(async () => new Response('hidden output', { status: 401 }));
  const events = await read();
  expect(events).toContainEqual({ type: 'fallback', scope: 'agent', reason: 'auth_failed' });
  const beta = events.find(e => e.type === 'beta')!.beta;
  expect(beta.policy).toBe('local');
  expect(beta.provider).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  expect((await read({}, 'error')).at(-1)).toMatchObject({ message: 'llm_auth_failed', requests: 1 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('pauses scans and decisions together after a 429, with zero further requests', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('hidden output', { status: 429, headers: { 'Retry-After': '10' } }));
  const events = await read();
  expect(events).toContainEqual({ type: 'fallback', scope: 'agent', reason: 'rate_limited' });
  expect(events.at(-1)).toMatchObject({ requests: 1 });
  vi.stubEnv('DEMO_REQUIRE_LLM', 'true');
  expect((await read({}, 'error')).at(-1)).toMatchObject({ message: 'llm_rate_limited', retryAfter: 10, requests: 0 });
  expect(() => new Budget().take('vision', 'nebius')).toThrow('rate_limited');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('counts every model call toward the three-decision and thirty-per-minute limits', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (let run = 0; run < 10; run++) {
    const budget = new Budget(undefined, 'agent');
    for (let i = 0; i < 3; i++) budget.take('nebius');
    expect(() => budget.take('nebius')).toThrow('budget_exhausted');
    expect(budget.used).toBe(3);
  }
  expect(() => new Budget().take('nebius')).toThrow('rate_limited');
  expect(console.warn).toHaveBeenCalledWith('obuzabe quota', 'nebius', 24, 'per minute');
});
