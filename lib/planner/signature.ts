import type { Hold, HoldType, Limb, MemoryEntry, MemoryMatch, Step, Vec } from '../types';

export const DIR8 = ['right', 'up-right', 'up', 'up-left', 'left', 'down-left', 'down', 'down-right'] as const;
export type Dir8 = (typeof DIR8)[number];
export const REACH_BUCKETS = ['<0.7', '0.7-0.85', '0.85+'] as const;
export type ReachBucket = (typeof REACH_BUCKETS)[number];

/** Spec 4.3: grip wins over shape when it is not a plain pull. */
export function holdType(h: Pick<Hold, 'shape' | 'grip'>): HoldType {
  return h.grip !== 'pull' ? h.grip : h.shape;
}

export function dir8(from: Vec, to: Vec): Dir8 {
  const a = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  const idx = Math.round(((a + 360) % 360) / 45) % 8;
  return DIR8[idx];
}

export function reachBucket(r: number): ReachBucket {
  if (r < 0.7) return '<0.7';
  if (r < 0.85) return '0.7-0.85';
  return '0.85+';
}

export function makeSignature(limb: Limb, dir: Dir8, r: number, type: HoldType): string {
  return `${limb}|${dir}|${reachBucket(r)}|${type}`;
}

export type ParsedSig = { limb: Limb; dir: Dir8; bucket: ReachBucket; type: HoldType };

export function parseSignature(sig: string): ParsedSig {
  const [limb, dir, bucket, type] = sig.split('|');
  return { limb: limb as Limb, dir: dir as Dir8, bucket: bucket as ReachBucket, type: type as HoldType };
}

const MIRROR_LIMB: Record<Limb, Limb> = { LH: 'RH', RH: 'LH', LF: 'RF', RF: 'LF' };
const mirrorDir = (d: Dir8): Dir8 => DIR8[(12 - DIR8.indexOf(d)) % 8 /* reflect across vertical */ ];

/** Spec 7.4 — similarity weights, max wins. */
export function similar(sig: string): Record<string, number> {
  const s = parseSignature(sig);
  const out: Record<string, number> = { [sig]: 1 };
  const put = (p: ParsedSig, w: number) => {
    const k = `${p.limb}|${p.dir}|${p.bucket}|${p.type}`;
    out[k] = Math.max(out[k] ?? 0, w);
  };
  const di = DIR8.indexOf(s.dir);
  put({ ...s, dir: DIR8[(di + 1) % 8] }, 0.5);
  put({ ...s, dir: DIR8[(di + 7) % 8] }, 0.5);
  const bi = REACH_BUCKETS.indexOf(s.bucket);
  if (bi > 0) put({ ...s, bucket: REACH_BUCKETS[bi - 1] }, 0.5);
  if (bi < 2) put({ ...s, bucket: REACH_BUCKETS[bi + 1] }, 0.5);
  put({ ...s, limb: MIRROR_LIMB[s.limb], dir: mirrorDir(s.dir) }, 0.5);
  if (s.type !== 'unknown') put({ ...s, type: 'unknown' }, 0.5);
  else for (const type of ['jug', 'pocket', 'crimp', 'foothold', 'pinch', 'sloper', 'volume', 'sidepull', 'undercling'] as const) {
    put({ ...s, type }, 0.5);
  }
  return out;
}

/** Weight of `candidate` against a set of remembered signatures. */
export function matchWeight(candidate: string, table: Record<string, number>): number {
  return table[candidate] ?? 0;
}

/** Rank by the strongest move match, then frequency. Preserve entry order on ties. */
export function matchMemory(entries: readonly MemoryEntry[], steps: readonly Pick<Step, 'index' | 'signature'>[]): MemoryMatch | undefined {
  let best: MemoryMatch | undefined;
  let bestWeight = 0;
  for (const entry of entries) {
    const table = similar(entry.signature);
    const hits: number[] = [];
    let weight = 0;
    for (const step of steps) {
      if (step.index <= 0 || !step.signature) continue;
      const w = matchWeight(step.signature, table);
      if (!w) continue;
      hits.push(step.index);
      weight = Math.max(weight, w);
    }
    if (hits.length && (!best || weight > bestWeight || (weight === bestWeight && entry.times > best.entry.times))) {
      best = { entry, steps: hits };
      bestWeight = weight;
    }
  }
  return best;
}
