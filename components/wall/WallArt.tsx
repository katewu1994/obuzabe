'use client';

import { memo, useMemo } from 'react';
import { MUTED, PANELS, WALL, WALL_H, WALL_W, smoothPath, sy, toSvg } from '@/lib/wall';
import type { Hold, RouteFile, Vec, WallHold } from '@/lib/types';

/** Shared <defs>: hold gradients, T-nut pattern, glows. Render once per <svg>. */
export const WallDefs = memo(function WallDefs({ routeColors = [] as string[] }: { routeColors?: string[] }) {
  const colors = { ...MUTED, ...Object.fromEntries(routeColors.map((c) => [c.replace('#', 'r'), c])) };
  return (
    <defs>
      {Object.entries(colors).map(([k, c]) => (
        <radialGradient key={k} id={`hold-${k}`} cx="0.36" cy="0.3" r="0.85">
          <stop offset="0" stopColor={shade(c, 0.28)} />
          <stop offset="0.55" stopColor={c} />
          <stop offset="1" stopColor={shade(c, -0.32)} />
        </radialGradient>
      ))}
      <pattern id="tnut" width="20" height="20" patternUnits="userSpaceOnUse" x="6" y={(WALL_H % 20) + 4}>
        <circle cx="10" cy="10.35" r="0.95" fill="#ffffff" opacity="0.06" />
        <circle cx="10" cy="10" r="0.85" fill="#16161b" />
      </pattern>
      <linearGradient id="panel-shade" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.06" />
        <stop offset="0.6" stopColor="#000000" stopOpacity="0" />
        <stop offset="1" stopColor="#000000" stopOpacity="0.22" />
      </linearGradient>
      <radialGradient id="wall-lamp" cx="0.35" cy="0" r="0.9">
        <stop offset="0" stopColor="#a39fb2" stopOpacity="0.16" />
        <stop offset="1" stopColor="#3b3b44" stopOpacity="0" />
      </radialGradient>
      <filter id="hold-shadow" x="-10%" y="-10%" width="120%" height="120%">
        <feGaussianBlur stdDeviation="0.9" />
      </filter>
      <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="2.6" result="b" />
        <feMerge>
          <feMergeNode in="b" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="4" />
      </filter>
    </defs>
  );
});

export function gradId(color: string) {
  return color.startsWith('#') ? `url(#hold-${color.replace('#', 'r')})` : `url(#hold-${color})`;
}

/** Lighten (amt > 0) or darken (amt < 0) a hex colour. */
export function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) =>
    Math.round(amt > 0 ? v + (255 - v) * amt : v * (1 + amt)),
  );
  return `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export const WallPanels = memo(function WallPanels() {
  const tones = ['#3d3d47', '#393a44', '#36363f'];
  const seams = [119, 241];
  return (
    <g>
      {/* floor mat */}
      <rect x={-120} y={sy(0)} width={WALL_W + 240} height={60} fill="#1b2433" />
      <rect x={-120} y={sy(0)} width={WALL_W + 240} height={3} fill="#2c3a52" />
      {PANELS.map((p, i) => {
        const d = p.pts.map((q, j) => `${j ? 'L' : 'M'}${q.x},${sy(q.y)}`).join('') + 'Z';
        return (
          <g key={i}>
            <path d={d} fill={tones[p.tone]} />
            <path d={d} fill="url(#panel-shade)" />
            <path d={d} fill="url(#tnut)" />
            <path d={d} fill="none" stroke="#25252c" strokeWidth={1.1} strokeLinejoin="round" />
          </g>
        );
      })}
      <rect x={0} y={sy(WALL_H + 10)} width={WALL_W} height={WALL_H + 10} fill="url(#wall-lamp)" pointerEvents="none" />
      {seams.map((x) => (
        <line key={x} x1={x} y1={sy(0)} x2={x} y2={sy(442.7)} stroke="#2b2b33" strokeWidth={0.6} />
      ))}
      <line x1={0} y1={sy(244)} x2={359.4} y2={sy(244)} stroke="#2b2b33" strokeWidth={0.6} />
      {[481, 603].map((x) => (
        <line key={x} x1={x} y1={sy(0)} x2={x + 23} y2={sy(453)} stroke="#2a2a31" strokeWidth={0.6} />
      ))}
    </g>
  );
});

type HoldArtProps = {
  outline: Vec[];
  center: Vec;
  w: number;
  h: number;
  fill: string;
  unknown?: boolean;
  dim?: number;
  pcaDeg?: number;
};

/** One hold body: gradient fill, top-left highlight, bolt (spec 12.1). Shadows are drawn separately. */
export const HoldArt = memo(function HoldArt({ outline, center, w, h, fill, unknown, dim = 1 }: HoldArtProps) {
  const d = useMemo(() => smoothPath(outline), [outline]);
  const c = toSvg(center);
  const r = Math.max(w, h);
  return (
    <g opacity={dim}>
      <path d={d} fill={fill} />
      <ellipse cx={c.x - w * 0.18} cy={c.y - h * 0.2} rx={w * 0.2} ry={h * 0.13} fill="#fff" opacity={0.2} />
      <circle cx={c.x} cy={c.y} r={Math.min(1.1, r * 0.09)} fill="#1a1a20" />
      {unknown && (
        <g transform={`translate(${c.x + w / 2},${c.y - h / 2})`}>
          <circle r={3.2} fill="#15151a" stroke="#fff" strokeOpacity={0.5} strokeWidth={0.4} />
          <text y={1.3} textAnchor="middle" fontSize={4.2} fontWeight={700} fill="#fff" fontFamily="var(--font-mono)">?</text>
        </g>
      )}
    </g>
  );
});

export function shadowPath(outline: Vec[]) {
  return smoothPath(outline.map((p) => ({ x: p.x + 0.7, y: p.y - 1.4 })));
}

type HoldsLayerProps = {
  holds: WallHold[];
  /** Route currently in focus: its holds are drawn on top in the route colour. */
  route?: RouteFile | null;
  /** 0..1 strength for the non-route holds. */
  othersDim?: number;
  /** Extra highlight per hold id of the focused route. */
  routeDim?: number;
};

export const HoldsLayer = memo(function HoldsLayer({ holds, route, othersDim = 1, routeDim = 1 }: HoldsLayerProps) {
  const others = holds.filter((h) => !route || h.route !== route.id);
  const mine = route ? holds.filter((h) => h.route === route.id) : [];
  const byId = useMemo(() => new Map(route?.holds.map((h) => [h.id, h] as const) ?? []), [route]);
  return (
    <g>
      <g filter="url(#hold-shadow)" opacity={0.55 * othersDim}>
        {others.map((h) => (
          <path key={h.id} d={shadowPath(h.outline)} fill="#0b0b0e" />
        ))}
      </g>
      {others.map((h) => (
        <HoldArt key={h.id} outline={h.outline} center={h.center} w={h.w} h={h.h} fill={gradId(h.color)} dim={othersDim} />
      ))}
      {route && (
        <g opacity={routeDim}>
          <g filter="url(#hold-shadow)" opacity={0.75}>
            {mine.map((h) => (
              <path key={h.id} d={shadowPath(h.outline)} fill="#060608" />
            ))}
          </g>
          {mine.map((h) => {
            const rh = h.routeHoldId ? byId.get(h.routeHoldId) : undefined;
            return (
              <HoldArt
                key={h.id}
                outline={h.outline}
                center={h.center}
                w={h.w}
                h={h.h}
                fill={gradId(route.color)}
                unknown={rh?.shape === 'unknown'}
              />
            );
          })}
        </g>
      )}
    </g>
  );
});

/** Monospace START / TOP tag (spec 12.1 layer 5). */
export function WallTag({ at, label, side = 'left', accent }: { at: Vec; label: string; side?: 'left' | 'right' | 'top'; accent?: string }) {
  const p = toSvg(at);
  const wpx = label.length * 3.5 + 6;
  const x = side === 'left' ? p.x - wpx - 9 : side === 'right' ? p.x + 9 : p.x - wpx / 2;
  const y = side === 'top' ? p.y - 19 : p.y - 4.5;
  return (
    <g pointerEvents="none">
      <rect x={x} y={y} width={wpx} height={9} rx={2.6} fill="#121216" stroke={accent ?? '#ffffff'} strokeOpacity={0.35} strokeWidth={0.4} />
      <text x={x + wpx / 2} y={y + 6.3} textAnchor="middle" fontSize={5} letterSpacing={0.6} fontWeight={700} fill="#f4f1e8" fontFamily="var(--font-mono)">
        {label}
      </text>
    </g>
  );
}

/** Preview in ascending order until the planner supplies a hand sequence. */
export function routePath(holds: Hold[], handOrder?: string[]) {
  const ordered = handOrder?.length
    ? handOrder.map(id => holds.find(h => h.id === id)!).filter(Boolean)
    : holds.filter(h => h.usage !== 'foot').sort((a, b) => a.center.y - b.center.y);
  return ordered.map((h, i) => {
    const p = toSvg(h.handPoint);
    return `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }).join('');
}

/** Dashed path through hand holds in order, with START / TOP tags. */
export function RouteOverlay({ route, handOrder, opacity = 1 }: { route: RouteFile; handOrder?: string[]; opacity?: number }) {
  const holds = route.holds;
  const d = routePath(holds, handOrder);
  const starts = holds.filter((h) => h.isStart);
  const top = holds.find((h) => h.isTop);
  const midX = holds.reduce((a, h) => a + h.center.x, 0) / holds.length;
  return (
    <g opacity={opacity}>
      <path d={d} fill="none" stroke="#f4f1e8" strokeOpacity={0.55} strokeWidth={0.9} strokeDasharray="2.4 2.8" strokeLinecap="round" strokeLinejoin="round" />
      {starts.map((s, i) => (
        <WallTag key={s.id} at={{ x: s.center.x - (i ? -s.w / 2 : s.w / 2), y: s.center.y }} label="START" side={starts.length > 1 && i ? 'right' : s.center.x > midX ? 'right' : 'left'} accent={route.color} />
      ))}
      {top && <WallTag at={{ x: top.center.x, y: top.center.y + top.h / 2 }} label="TOP" side="top" accent={route.color} />}
    </g>
  );
}

export function routeHoldPoint(route: RouteFile, id: string, foot: boolean): Vec {
  const h = route.holds.find((x) => x.id === id) as Hold;
  return foot ? h.footPoint : h.handPoint;
}

export { WALL };
