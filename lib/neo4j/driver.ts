import { AsyncLocalStorage } from 'node:async_hooks';
import neo4j, { type Driver, type Record as Row, type Transaction } from 'neo4j-driver';
import { Budget, RequestError } from '../server/limits';

function connection() {
  const uri = process.env.NEO4J_URI?.trim();
  const user = process.env.NEO4J_USERNAME?.trim() || process.env.NEO4J_USER?.trim();
  const password = process.env.NEO4J_PASSWORD;
  const database = process.env.NEO4J_DATABASE?.trim() || undefined;
  if (!uri || !user || !password) return;
  return { uri, user, password, database };
}
export const configured = () => Boolean(connection());
const singleton = globalThis as typeof globalThis & { obuzabeDb?: Driver };
function openSession(readOnly: boolean) {
  const config = connection();
  if (!config) throw new RequestError(503, 'neo4j_not_configured');
  const { uri, user, password, database } = config;
  const address = URL.parse(uri);
  if (!address?.hostname || address.username || address.password ||
      !/^(neo4j|bolt)(\+s|\+ssc)?:$/.test(address.protocol)) throw new RequestError(503, 'invalid_neo4j_uri');
  if (/\.neo4j\.io\.?$/i.test(address.hostname) && address.protocol !== 'neo4j+s:')
    throw new RequestError(503, 'use_aura_neo4j_plus_s_uri');
  const driver = singleton.obuzabeDb ??= neo4j.driver(uri, neo4j.auth.basic(user, password), {
    // A cold Aura session may need TLS plus routing discovery before the first query.
    connectionTimeout: 5000, connectionAcquisitionTimeout: 6000, maxTransactionRetryTime: 0,
    disableLosslessIntegers: true, maxConnectionPoolSize: 5,
  });
  return driver.session({ database, defaultAccessMode: readOnly ? neo4j.session.READ : neo4j.session.WRITE });
}

export async function closeDriver() {
  await singleton.obuzabeDb?.close();
  delete singleton.obuzabeDb;
}

export type Query = (cypher: string, params?: Record<string, unknown>) => Promise<Row[]>;
// A synthetic rehearsal spans memory, multiple searches and a snapshot.
// Scope rollback to the calling task, never an HTTP parameter or global flag.
const rehearsal = new AsyncLocalStorage<boolean>();
export function withGraphRollback<T>(work: () => Promise<T>) {
  return rehearsal.run(true, work);
}

export async function transaction<T>(budget: Budget, run: (query: Query) => Promise<T>, timeout = 8000,
  readOnly = false, disposition: 'commit' | 'rollback' = 'commit') {
  const session = openSession(readOnly);
  const signal = AbortSignal.any([budget.signal, AbortSignal.timeout(timeout)]);
  let tx: Transaction | undefined;
  const job = async () => {
    signal.throwIfAborted();
    // Reserve the first query before opening a connection so failed connections count too.
    budget.take('neo4j');
    let first = true;
    tx = await session.beginTransaction({ timeout });
    const value = await run(async (cypher, params) => {
      signal.throwIfAborted();
      if (!first) budget.take('neo4j');
      first = false;
      return (await tx!.run(cypher, params)).records;
    });
    signal.throwIfAborted();
    if (disposition === 'rollback' || rehearsal.getStore()) await tx.rollback();
    else await tx.commit();
    return value;
  };
  let abort: () => void;
  const stop = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([job(), stop]);
  } finally {
    signal.removeEventListener('abort', abort!);
    void session.close().catch(() => {});
  }
}
