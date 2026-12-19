import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateGraph, type StateGraph } from '../planner/stateGen';
import { RouteFileSchema } from '../types';
import { ROUTES, type RouteId } from '../wall';

const loaded = new Map<string, StateGraph>();
const graphs = new Map<string, Promise<StateGraph>>();
const folder = () => process.env.OBUZABE_CACHE_DIR ?? (process.env.VERCEL === '1'
  ? '/tmp/obuzabe-graphs' : join(process.cwd(), 'data', 'cache', 'graphs'));
export const routeFor = (id: RouteId) => RouteFileSchema.parse(ROUTES[id]);

export type Profile = { graph: StateGraph; version: string; cached: boolean };
export async function profile(id: RouteId, height: number, ape: number): Promise<Profile> {
  const route = routeFor(id);
  const version = createHash('sha256').update(JSON.stringify(['graph-v9-release-support', route, height, ape])).digest('hex');
  const hit = loaded.get(version) ?? graphs.get(version);
  if (hit) return { graph: await hit, version, cached: true };
  let cached = false;
  const load = async () => {
    const path = join(folder(), `${id}-${height}-${ape.toFixed(2)}.json`);
    try {
      const data = JSON.parse(await readFile(path, 'utf8'));
      if (data.version === version && data.graph?.states && data.graph?.edges) {
        cached = true;
        return data.graph as StateGraph;
      }
    } catch { /* Missing or incomplete precomputation. */ }
    const graph = generateGraph(route, height, ape);
    try {
      await mkdir(folder(), { recursive: true });
      const tmp = path + '.' + randomUUID();
      await writeFile(tmp, JSON.stringify({ graph, version }));
      await rename(tmp, path);
    } catch { /* A read-only server can still keep a bounded in-process cache. */ }
    return graph;
  };
  const job = load();
  graphs.set(version, job);
  try {
    const graph = await job;
    if (loaded.size >= 8) loaded.delete(loaded.keys().next().value!);
    loaded.set(version, graph);
    return { graph, version, cached };
  } finally {
    graphs.delete(version);
  }
}
