import { configured } from '../neo4j/driver';
import { neoPlan } from '../neo4j/planner';
import { candidates } from '../planner/engine/candidates';
import type { CostCtx } from '../planner/cost';
import type { AgentEvent, Beta, RouteFile } from '../types';
import { RequestError, type Budget } from './limits';
import { motionFeedback, refineMotion } from './motion';
import type { Profile } from './profiles';

export type Emit = (event: AgentEvent) => void;
export function planner(engine: Beta['engine'], budget: Budget, emit: Emit) {
  let service = process.env.PYTHON_API_URL?.trim() || process.env.MOTION_SERVICE_URL?.trim();
  let checked: { graph: Profile['graph']; feedback: CostCtx['motionPenalties'] } | undefined;
  return async (route: RouteFile, profile: Profile, ctx: CostCtx, k = 3, round = 1) => {
    budget.signal.throwIfAborted();
    // Height comparison reuses the planner for independent first searches.
    if (round === 1 || checked?.graph !== profile.graph) checked = undefined;
    const search = checked?.feedback ? { ...ctx, motionPenalties: checked.feedback } : ctx;
    let seeds: Beta[] | undefined;
    if (engine === 'neo4j') {
      if (configured()) {
        try {
          seeds = await neoPlan(route, profile, search, budget, k, round);
        } catch {
          budget.signal.throwIfAborted();
        }
      }
      if (!seeds) {
        emit({ type: 'fallback', scope: 'engine', reason: configured() ? 'neo4j_unavailable' : 'not_configured' });
        engine = 'ts';
      }
    }
    seeds ??= await candidates(route, profile.graph, search, k, undefined, round);
    // Once the solver has answered, graph-only replacements could revive
    // a rejected path. An empty revision keeps the reader's verified batch.
    const fallback = checked ? [] : seeds;
    if (!service || !seeds.length) return fallback;
    // Release any graph transaction before waiting for the numerical solver.
    try {
      const solved = await refineMotion(service, route, profile.graph, seeds, ctx.personal.mobility, budget);
      checked = { graph: profile.graph, feedback: solved.length ? motionFeedback(profile.graph, solved[0]) : undefined };
      return solved;
    } catch (err) {
      budget.signal.throwIfAborted();
      service = undefined; // one failure per request, including reflection and comparison
      emit({ type: 'fallback', scope: 'motion', reason: err instanceof RequestError ? err.message : 'motion_unavailable' });
      return fallback;
    }
  };
}
