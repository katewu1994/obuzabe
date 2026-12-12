import neo4j, { type Driver } from 'neo4j-driver';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkDatabase, serviceError } from '@/lib/neo4j/check';
import { closeDriver, configured } from '@/lib/neo4j/driver';
import { Budget } from '@/lib/server/limits';

beforeEach(() => {
  vi.stubEnv('NEO4J_URI', 'neo4j+s://example.databases.neo4j.io');
  vi.stubEnv('NEO4J_USERNAME', 'aura-test');
  vi.stubEnv('NEO4J_USER', '');
  vi.stubEnv('NEO4J_PASSWORD', 'dummy');
  vi.stubEnv('NEO4J_DATABASE', 'neo4j');
});
afterEach(async () => {
  await closeDriver();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function stubDriver() {
  const run = vi.fn().mockResolvedValueOnce({ records: [{ get: () => false }] })
    .mockResolvedValueOnce({ records: [{}] });
  const session = vi.fn().mockReturnValue({
    beginTransaction: async () => ({ run, commit: async () => {} }), close: async () => {},
  });
  const driver = vi.spyOn(neo4j, 'driver').mockReturnValue({ session, close: async () => {} } as unknown as Driver);
  return { driver, run, session };
}

it('accepts the standard Aura download and probes with two read-only statements', async () => {
  const { driver, run, session } = stubDriver();
  const budget = new Budget();
  expect(await checkDatabase(budget)).toEqual({ connected: true, contents: 'empty', dijkstra: true });
  expect(driver.mock.calls[0][1]).toMatchObject({ principal: 'aura-test' });
  expect(session).toHaveBeenCalledWith({ database: 'neo4j', defaultAccessMode: 'READ' });
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[1][0]).toContain('apoc.algo.dijkstra');
  expect(budget.used).toBe(2);
});

it('supports the previous user variable and distinguishes restricted APOC access', async () => {
  vi.stubEnv('NEO4J_USERNAME', '');
  vi.stubEnv('NEO4J_USER', 'legacy');
  const { driver, run } = stubDriver();
  run.mockReset().mockResolvedValueOnce({ records: [{ get: () => true }] }).mockResolvedValueOnce({ records: [] });
  expect(await checkDatabase(new Budget())).toMatchObject({ connected: true, contents: 'obuzabe_profiles', dijkstra: false });
  expect(driver.mock.calls[0][1]).toMatchObject({ principal: 'legacy' });
});

it('never attempts an incomplete or insecure Aura connection', async () => {
  const { driver } = stubDriver();
  const budget = new Budget();
  vi.stubEnv('NEO4J_URI', 'neo4j://example.databases.neo4j.io');
  await expect(checkDatabase(budget)).rejects.toThrow('use_aura_neo4j_plus_s_uri');
  vi.stubEnv('NEO4J_PASSWORD', '');
  expect(configured()).toBe(false);
  await expect(checkDatabase(budget)).rejects.toThrow('neo4j_not_configured');
  expect(driver).not.toHaveBeenCalled();
  expect(budget.used).toBe(0);
});

it('reports a stable reason without exposing raw provider messages', () => {
  expect(serviceError({ code: 'Neo.ClientError.Security.Unauthorized', message: 'sensitive' })).toBe('neo4j_auth_failed');
  expect(serviceError(new Error('sensitive'))).toBe('service_check_failed');
});
