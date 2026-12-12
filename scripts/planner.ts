import { readFile } from 'node:fs/promises';
import { agentSchema, signature } from '../lib/contracts';
import { candidates } from '../lib/planner/engine/candidates';
import { goalWeights } from '../lib/planner/cost';
import { similar } from '../lib/planner/signature';
import { emptyMemory } from '../lib/server/memoryModel';
import { profile, routeFor } from '../lib/server/profiles';
import { RouteFileSchema } from '../lib/types';
import { isRouteId, ROUTE_IDS, type RouteId } from '../lib/wall';

async function generate(id: RouteId, height: number, show: boolean, choice?: { mode: string; sig: string }) {
  const start = performance.now();
  const { graph: g, cached } = await profile(id, height, 1);
  const table = choice ? similar(choice.sig) : {};
  const betas = await candidates(routeFor(id), g, {
    w: goalWeights([]), personal: emptyMemory().personal,
    avoid: choice?.mode === '--avoid' ? table : {}, practice: choice?.mode === '--practice' ? table : {},
  }, show ? 3 : 1);
  console.log(g.profileId, { states: Object.keys(g.states).length, edges: Object.values(g.edges).flat().length,
    starts: g.startUids.length, tops: g.topUids.length, reachable: betas.length > 0,
    cached, ms: Math.round(performance.now() - start) });
  if (show) for (const b of betas) {
    console.log(b.betaId, b.totalCost, b.metrics);
    console.table([...b.entry.slice(1), ...b.steps.slice(1)].map(s => ({
      step: s.index <= 0 ? 'entry ' + (s.index + b.entry.length - 1) : s.index,
      limb: s.movingLimb, from: s.from ?? 'mat', hold: s.to, reach: s.reachRatio.toFixed(3),
      swing: s.coordination!.barnDoor.toFixed(3), signature: s.signature, match: s.matches?.mode ?? '',
    })));
  }
}

async function main() {
  const [command, id, height, mode, sig, ...rest] = process.argv.slice(2);
  if (command === 'validate-route') {
    const files = !id ? ROUTE_IDS.map(routeFor) : [isRouteId(id) ? routeFor(id)
      : RouteFileSchema.parse(JSON.parse(await readFile(id, 'utf8')))];
    for (const route of files) {
      console.log(route.id, route.holds.length, 'holds', route.annotation.pxPerCm, 'px/cm');
      if (route.annotation.pxPerCm < 2) console.warn('Calibration below the 2 px/cm target. Review the annotation.');
    }
    return;
  }
  if (command === 'precompute') {
    for (const route of ROUTE_IDS) for (const h of [162, 180]) await generate(route, h, false);
    return;
  }
  const input = agentSchema.safeParse({ routeId: id, heightCm: Number(height) });
  if (!input.success || rest.length || (mode && (command !== 'plan' || !['--avoid', '--practice'].includes(mode)
    || !signature.safeParse(sig).success))) throw new Error(`Expected ${ROUTE_IDS.join('|')} <height 140..200> [--avoid|--practice "signature"]`);
  await generate(input.data.routeId, input.data.heightCm, command === 'plan', mode ? { mode, sig } : undefined);
}
main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
