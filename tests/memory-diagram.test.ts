import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MoveDiagram } from '@/components/reader/MoveDiagram';
import { Climber } from '@/components/wall/Climber';
import { frameAt } from '@/hooks/usePlayback';
import { bodyDims } from '@/lib/body/anthropometry';
import { MOVE_MS, SHIFT_MS } from '@/lib/body/motion';
import { goalWeights } from '@/lib/planner/cost';
import { candidates } from '@/lib/planner/engine/candidates';
import { emptyMemory } from '@/lib/server/memoryModel';
import { profile, routeFor } from '@/lib/server/profiles';
import { routeHold, toSvg } from '@/lib/wall';

it('shows the playback pose and exact hand or foot anchors for each selected move', async () => {
  const route = routeFor('coral');
  const { graph } = await profile('coral', 162, 1);
  const [beta] = await candidates(route, graph, {
    w: goalWeights(['stable']), avoid: {}, practice: {}, personal: emptyMemory().personal,
  }, 1);
  const dims = bodyDims(beta.heightCm, beta.ape);
  for (const index of [1, 3, 9]) {
    const step = beta.steps[index];
    const frame = frameAt(route, beta, index, SHIFT_MS / MOVE_MS);
    const limb = step.movingLimb!;
    const from = toSvg(frame.ends[limb]);
    const to = toSvg(frameAt(route, beta, index, 1).ends[limb]);
    const center = toSvg(routeHold(route, step.to!).center);
    const svg = renderToStaticMarkup(createElement(MoveDiagram, { route, beta, dims, step }));
    expect(svg).toContain(renderToStaticMarkup(createElement(Climber, {
      ...frame, d: dims, mobility: beta.metrics.mobNeed, moving: limb, target: null,
    })));
    expect(svg).toContain(`<circle cx="${from.x}" cy="${from.y}"`);
    expect(svg).toContain(`translate(${to.x} ${to.y}) rotate(`);
    expect(svg).toContain(`<circle cx="${center.x}" cy="${center.y}"`);
  }
});
