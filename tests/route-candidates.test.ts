import { expect, it } from 'vitest';
import { findRouteCandidates, type CandidateHold } from '@/lib/vision/candidates';
import { photoCandidates, reviewNeutralHolds } from '@/lib/vision/photoCandidates';
import { PHOTO, ROUTES, WALL, WALL_H } from '@/lib/wall';

const point = (x: number, y: number, color = 'green'): CandidateHold =>
  ({ id: [x, y, color].join('-'), center: { x, y }, color, w: 4, h: 4, route: null });

it('recovers the nine distinct green positions beside Coral, without stealing Jade or editing Coral', () => {
  const before = structuredClone(WALL.holds);
  const routes = findRouteCandidates(WALL.holds, WALL_H, Object.values(ROUTES));
  const green = routes.find(r => r.color === 'green')!;
  expect(green.holds.map(h => h.id)).toEqual([
    'D152', 'D140', 'D114', 'D095', 'D074', 'D054', 'M001', 'D022', 'D009',
  ]);
  expect(green.partial).toBe(false);
  expect(green.start.map(h => h.id)).toEqual(['D095', 'D114']);
  expect(green.finish.map(h => h.id)).toEqual(['D009']);
  expect(routes.some(r => r.color === 'orange' && !r.partial)).toBe(true);
  expect(routes.some(r => r.partial)).toBe(true);
  const feet = Object.values(ROUTES).flatMap(r => r.holds.filter(h => h.usage === 'foot').map(h => h.sourceId));
  for (const h of routes.flatMap(r => r.holds)) if (h.route) expect(feet).toContain(h.id);
  expect(WALL.holds).toEqual(before);
});

it('separates staggered same-colour lines and preserves the result under reordering and scaling', () => {
  const holds = Array.from({ length: 12 }, (_, i) => point(25 + (i % 2) * 10, i * 8));
  const other = [5, 23, 41, 59, 77].map(y => point(75, y));
  const all = [...holds, ...other, point(25.1, 0.1), point(25, 34, 'orange')];
  const result = findRouteCandidates(all, 100);
  expect(result.map(r => r.holds.map(h => h.center.x))).toEqual([Array(6).fill(25), Array(6).fill(35), Array(5).fill(75)]);
  const scaled = all.reverse().map(h => ({ ...h, w: 8, h: 8, center: { x: h.center.x * 2, y: h.center.y * 2 } }));
  expect(findRouteCandidates(scaled, 200).map(r => r.holds.map(h => h.id)))
    .toEqual(result.map(r => r.holds.map(h => h.id)));
});

it('estimates both ends across the seven sample lines, including distinct white and blue holds', () => {
  const width = PHOTO.widthPx, height = PHOTO.heightPx;
  const data = new Uint8ClampedArray(width * height * 4);
  // Representative interior colours sampled from the wall photo. All of
  // these positions were recorded as grey by the original detector.
  const samples: Record<string, number[]> = {
    D045: [183, 211, 235], D046: [185, 215, 235], D070: [175, 207, 232],
    D072: [183, 213, 238], D098: [158, 202, 239], D145: [172, 206, 235],
    D097: [181, 209, 231], D121: [169, 209, 244], D125: [185, 215, 239],
    D155: [176, 218, 242], D157: [175, 219, 246],
    D018: [97, 168, 223], D081: [75, 132, 207],
    D119: [69, 121, 196], D122: [55, 143, 215], D154: [57, 102, 183],
  };
  for (const h of WALL.holds) {
    if (!samples[h.id]) continue;
    const x = Math.round(WALL.originPx.x + h.center.x * WALL.pxPerCm);
    const y = Math.round(WALL.originPx.y - h.center.y * WALL.pxPerCm);
    for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
      // A single bright bolt or dark centre should not decide the colour.
      data.set(i === 0 && j === 0 ? [245, 245, 245] : samples[h.id], 4 * ((y + i) * width + x + j));
    }
  }
  const corrected = reviewNeutralHolds(WALL, width, height, () => ({ width, height, data }));
  expect(corrected.find(h => h.id === 'D119')?.color).toBe('blue');
  expect(WALL.holds.find(h => h.id === 'D097')).toMatchObject({ color: 'grey', route: 'ruby' });
  const routes = findRouteCandidates(corrected, WALL_H, Object.values(ROUTES));
  expect(routes).toHaveLength(7);
  const left = routes.find(r => r.color === 'white' && r.holds.some(h => h.id === 'D145'))!;
  expect(left.start.map(h => h.id)).toEqual(['D098']);
  expect(left.finish.map(h => h.id)).toEqual(['D007']);
  const blue = routes.find(r => r.color === 'blue')!;
  expect(blue.start.map(h => h.id)).toEqual(['D119', 'D122']);
  expect(blue.finish.map(h => h.id)).toEqual(['D002']);
  const orange = routes.find(r => r.color === 'orange')!;
  expect(orange.start.map(h => h.id)).toEqual(['D108']);
  expect(orange.finish.map(h => h.id)).toEqual(['D003']);
  const white = routes.find(r => r.color === 'white' && r.holds.some(h => h.id === 'D157'))!;
  expect(white.holds.map(h => h.id).sort()).toEqual(['D028', 'D029', 'D065', 'D097', 'D121', 'D125', 'D155', 'D157']);
  expect(white.path.map(h => h.id)).toEqual(['D157', 'D121', 'D097', 'D065', 'D029']);
  expect(white.start.map(h => h.id)).toEqual(['D121', 'D097']);
  expect(white.finish.map(h => h.id)).toEqual(['D028', 'D029']);
  const middle = routes.find(r => r.color === 'white' && r.holds.some(h => h.id === 'D073'))!;
  expect(middle.start).toEqual([]);
  expect(middle.finish.map(h => h.id)).toEqual(['D006']);
  expect(middle.holds.some(h => h.id === 'D001')).toBe(false);
  const pink = routes.find(r => r.color === 'pink')!;
  expect(pink.start.map(h => h.id)).toEqual(['D107', 'D118']);
  expect(pink.finish).toEqual([]);
});

it('keeps hand estimates separate from feet, avoids false pairs and leaves missing ends empty', () => {
  const holds = [2, 18, 28, 38, 52, 71, 88, 96].map(y => point(40, y));
  holds[1].shape = holds.at(-1)!.shape = 'foothold';
  holds[2].w = 8; // A single broad start does not need a higher, staggered partner.
  const [line] = findRouteCandidates(holds, 100);
  expect(line.start).toEqual([holds[2]]);
  expect(line.finish).toEqual([holds[6]]);
  expect(line.path).toEqual(holds);
  const [feet] = findRouteCandidates(holds.map(h => ({ ...h, shape: 'foothold' })), 100);
  expect(feet.start).toEqual([]);
  expect(feet.finish).toEqual([]);
});

it('picks same-level alternatives in left-to-right order independent of scale and image margins', () => {
  const holds = [5, 23, 41, 59, 77, 95].map(y => point(25, y));
  holds.push(point(35, 22), point(35, 96));
  for (const scale of [1, 3]) {
    const offset = 46 * scale;
    const projected = holds.map(h => ({ ...h, w: h.w * scale, h: h.h * scale,
      center: { x: h.center.x * scale, y: h.center.y * scale + offset } }));
    const [r] = findRouteCandidates(projected.reverse(), 100 * scale, [], offset);
    expect(r.start.map(h => h.id)).toEqual([holds[1].id, holds[6].id]);
    expect(r.finish.map(h => h.id)).toEqual([holds[5].id, holds[7].id]);
  }
});

it('rejects short clusters, long gaps, duplicate detections and protected holds', () => {
  const line = [10, 30, 50, 70, 90].map(y => point(40, y));
  expect(findRouteCandidates(line, 100)).toHaveLength(1);
  expect(findRouteCandidates([...line, { ...line[0], id: 'owned', route: 'known' }], 100)).toEqual([]);
  expect(findRouteCandidates([4, 8, 12, 16, 20, 24, 70, 85, 94].map(y => point(0, y)), 100)).toEqual([]);
  expect(findRouteCandidates([line[0], ...line.slice(2), ...line.slice(2)], 100)).toEqual([]);
});

it('projects service detections with the photo offset and pixel scale without sampling the canvas', () => {
  const wall = { ...WALL, pxPerCm: 2, originPx: { x: 30, y: 225 }, wall: { heightCm: 100, widthCm: 150 },
    holds: [10, 30, 50, 70, 90].map(y => ({ ...WALL.holds[0], ...point(40, y) })) };
  const routes = photoCandidates(360, 250, wall, () => { throw new Error('unexpected pixel read'); });
  expect(routes[0].holds.map(h => h.center)).toEqual([45, 85, 125, 165, 205].map(y => ({ x: 110, y })));
  expect(routes[0].start.map(h => h.center.y)).toEqual([85]);
  expect(routes[0].finish.map(h => h.center.y)).toEqual([205]);
  wall.holds[1].shape = 'foothold';
  expect(photoCandidates(360, 250, wall, () => { throw new Error('unexpected pixel read'); })[0].start).toEqual([]);
});

it('groups unregistered photo pixels locally and ignores a solid coloured wall, shadows and bolt holes', () => {
  const width = 360, height = 260, data = new Uint8ClampedArray(width * height * 4);
  const pixels = () => ({ width, height, data });
  for (let i = 0; i < data.length; i += 4) data.set([30, 97, 190, 255], i);
  expect(photoCandidates(width, height, undefined, pixels)).toEqual([]);
  for (let y = 30; y <= 230; y += 40) {
    for (let dx = -5; dx <= 5; dx++) for (let dy = -5; dy <= 5; dy++) {
      if (dx * dx + dy * dy > 25) continue;
      const put = (x: number, rgb: number[]) => data.set([...rgb, 255], ((y + dy) * width + x + dx) * 4);
      put(55, [22, 119, 74]);
      put(85, [236, 132, 50]);
      put(165, [25, 80, 160]);
      put(305, [175, 219, 246]);
      if (dx * dx + dy * dy <= 2) put(250, [200, 40, 50]);
    }
  }
  const routes = photoCandidates(width * 2, height * 2, undefined, pixels);
  expect(routes.map(r => [r.color, r.holds.length])).toEqual([['green', 6], ['orange', 6], ['white', 6]]);
  expect(routes[0].holds[0].center).toEqual({ x: 111, y: 59 });
  expect(routes[0].start.map(h => h.center)).toEqual([{ x: 111, y: 139 }]);
  expect(routes[0].finish.map(h => h.center)).toEqual([{ x: 111, y: 459 }]);
});
