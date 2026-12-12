/** Spec 5.3. All angles are degrees. */
export const MOBILITIES = [0.8, 1, 1.2] as const;
export type Limits = {
  bend: number; flex: number; abd: number; frog: number; inward: number; add: number; ext: number;
};

export const ROM: Record<'leg' | 'arm', Limits[]> = {
  leg: [
    { bend: 135, flex: 105, abd: 35, frog: 45, inward: 15, add: 15, ext: 10 },
    { bend: 145, flex: 115, abd: 45, frog: 55, inward: 20, add: 20, ext: 15 },
    { bend: 150, flex: 125, abd: 55, frog: 70, inward: 25, add: 25, ext: 20 },
  ],
  arm: [
    { bend: 145, flex: 165, abd: 165, frog: 90, inward: 60, add: 120, ext: 40 },
    { bend: 150, flex: 180, abd: 180, frog: 90, inward: 60, add: 130, ext: 50 },
    { bend: 155, flex: 180, abd: 180, frog: 90, inward: 60, add: 140, ext: 60 },
  ],
};

export function thetaMax(alpha: number, l: Limits) {
  const a = Math.abs(alpha);
  if (a >= 120) return l.ext;
  const side = alpha < 0 ? l.add : l.abd;
  if (a > 90) return side + (l.ext - side) * (a - 90) / 30;
  const start = alpha < 0 ? l.inward : l.frog;
  return a <= start ? l.flex : l.flex + (side - l.flex) * (a - start) / (90 - start);
}

export function minDistance(a: number, b: number, bend: number) {
  return Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(bend * Math.PI / 180));
}
