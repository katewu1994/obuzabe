import { type Budget, RequestError } from '../server/limits';
import { transaction, type Query } from './driver';

export async function hasDijkstra(query: Query) {
  const rows = await query("SHOW PROCEDURES EXECUTABLE BY CURRENT USER YIELD name WHERE name = 'apoc.algo.dijkstra' RETURN name");
  return rows.length === 1;
}

/** Read-only preflight. Never return credentials, connection addresses or user data. */
export function checkDatabase(budget: Budget) {
  return transaction(budget, async query => {
    const [row] = await query(`RETURN EXISTS { MATCH (n) } AS populated,
      EXISTS { MATCH (:Profile:Obuzabe) } AS profiles`);
    return {
      connected: true,
      contents: row.get('profiles') ? 'obuzabe_profiles' : row.get('populated') ? 'nonempty' : 'empty',
      dijkstra: await hasDijkstra(query),
    };
  }, 12000, true);
}

export function serviceError(err: unknown) {
  if (err instanceof RequestError) return err.message;
  const { code, name } = (err ?? {}) as { code?: string; name?: string };
  if (code === 'Neo.ClientError.Security.Unauthorized') return 'neo4j_auth_failed';
  if (code === 'Neo.ClientError.Security.Forbidden') return 'neo4j_access_denied';
  if (code === 'Neo.ClientError.Security.AuthenticationRateLimit') return 'neo4j_auth_rate_limited';
  if (code === 'Neo.ClientError.Database.DatabaseNotFound') return 'neo4j_database_not_found';
  if (code === 'Neo.ClientError.Procedure.ProcedureNotFound') return 'neo4j_apoc_unavailable';
  if (code === 'ServiceUnavailable' || code === 'SessionExpired') return 'neo4j_unreachable';
  if (name === 'TimeoutError') return 'neo4j_timed_out';
  return 'service_check_failed';
}
