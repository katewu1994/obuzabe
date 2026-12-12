// Each feature needs its own explicit model. Never send a photo to the text model by default.
export function aiConfig(purpose: 'agent' | 'markers', probeModel?: string) {
  const key = process.env.NEBIUS_API_KEY?.trim();
  const model = (purpose === 'agent' ? probeModel ?? process.env.NEBIUS_MODEL : process.env.NEBIUS_VISION_MODEL)?.trim();
  if (!key || !model) return null;
  return { provider: 'nebius', key, model, baseURL: 'https://api.tokenfactory.nebius.com/v1/' } as const;
}

export type AIConfig = NonNullable<ReturnType<typeof aiConfig>>;
export function requireModel() {
  return process.env.DEMO_REQUIRE_LLM?.trim().toLowerCase() === 'true';
}

export function agentProvider() {
  return aiConfig('agent')?.provider ?? null;
}
