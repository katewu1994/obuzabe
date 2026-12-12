import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';

/** Keep tests away from the demo climber, including when .env.local is present. */
export function isolatedDemo() {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'obuzabe-test-'));
    for (const key of ['NEO4J_URI', 'NEBIUS_API_KEY', 'VISION_SERVICE_URL', 'MOTION_SERVICE_URL', 'MOTION_SERVICE_TOKEN',
      'NEBIUS_MODEL', 'NEBIUS_VISION_MODEL', 'VERCEL', 'PYTHON_API_URL']) vi.stubEnv(key, '');
    vi.stubEnv('OBUZABE_DATA_DIR', dir);
    vi.stubEnv('DEMO_CLIMBER_ID', 'test');
    vi.stubEnv('PLANNER_ENGINE', 'ts');
    vi.stubEnv('AGENT_MODE', 'local');
    vi.stubEnv('DEMO_REQUIRE_LLM', 'false');
    vi.stubEnv('AGENT_TIMEOUT_MS', '25000');
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (dir) await rm(dir, { recursive: true, force: true });
  });
}
export const url = 'http://127.0.0.1:3000/api/';
export function post(data: unknown, headers: Record<string, string> = {}) {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data) });
}
