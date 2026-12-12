import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WallStage } from '@/components/wall/WallStage';
import { PANELS, sy } from '@/lib/wall';

it('keeps every wall panel in one fixed SVG frame with and without playback', () => {
  const frames = [null, createElement('div', null, 'Playback')].map(playbackOverlay => {
    const html = renderToStaticMarkup(createElement(WallStage, {
      ariaLabel: 'Wall', children: createElement('g'), playbackOverlay,
    }));
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).not.toContain('<button');
    return html.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number);
  });
  expect(frames[0]).toEqual(frames[1]);
  const [x, y, w, h] = frames[0];
  for (const p of PANELS.flatMap(panel => panel.pts)) {
    expect(p.x).toBeGreaterThanOrEqual(x);
    expect(p.x).toBeLessThanOrEqual(x + w);
    expect(sy(p.y)).toBeGreaterThanOrEqual(y);
    expect(sy(p.y)).toBeLessThanOrEqual(y + h);
  }
});
