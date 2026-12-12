import type { HoldType, Limb } from '@/lib/types';
import { DIR8, type Dir8 } from '@/lib/planner/signature';

const DOT: Record<Limb, [number, number]> = { LH: [6, 5], RH: [18, 5], LF: [8.5, 21], RF: [15.5, 21] };

/** Tiny body glyph: which limb moves, and where to. */
export function LimbGlyph({ limb, dir, size = 24, color = '#c8ef6b' }: { limb: Limb | null; dir?: Dir8 | null; size?: number; color?: string }) {
  const a = dir ? (DIR8.indexOf(dir) * 45 * Math.PI) / 180 : 0;
  const m = limb ? DOT[limb] : null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 26" aria-hidden>
      <circle cx="12" cy="6" r="2.6" fill="currentColor" opacity=".55" />
      <path d="M12 9v8M6 5l6 5 6-5M8.5 21l3.5-4 3.5 4" stroke="currentColor" strokeOpacity=".35" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {(Object.keys(DOT) as Limb[]).map((l) => (
        <circle key={l} cx={DOT[l][0]} cy={DOT[l][1]} r={l === limb ? 3 : 2} fill={l === limb ? color : 'currentColor'} opacity={l === limb ? 1 : 0.45} />
      ))}
      {m && dir && (
        <path
          d={`M${m[0]},${m[1]} l${Math.cos(a) * 5.5},${-Math.sin(a) * 5.5}`}
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
          markerEnd="url(#arrowhead)"
        />
      )}
    </svg>
  );
}

/** Pictograms for the 8 base hold types + volume / unknown (spec 4.3). */
export function HoldGlyph({ type, size = 22, color = 'currentColor' }: { type: HoldType; size?: number; color?: string }) {
  const s = { fill: color } as const;
  const st = { stroke: color, fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  let body;
  switch (type) {
    case 'jug':
      body = <path {...s} d="M4 9c0-3 3.6-5 8-5s8 2 8 5c0 4-3.2 9-8 9S4 13 4 9Zm4 .5c0 2 1.8 3.5 4 3.5s4-1.5 4-3.5c-1.2.8-2.5 1.1-4 1.1S9.2 10.3 8 9.5Z" fillRule="evenodd" />;
      break;
    case 'pocket':
      body = <path {...s} d="M12 3c5 0 8.5 3.4 8.5 8S17 20 12 20 3.5 16 3.5 11.2 7 3 12 3Zm0 5.2a3 2.4 0 1 0 0 4.8 3 2.4 0 0 0 0-4.8Z" fillRule="evenodd" />;
      break;
    case 'crimp':
      body = <path {...s} d="M3 13.5c2-2.6 5.4-3.6 9-3.6s7 1 9 3.6c-.6 1.4-2 2-3.6 2H6.6C5 15.5 3.6 14.9 3 13.5Z" />;
      break;
    case 'foothold':
      body = <path {...s} d="M8 15c0-2.4 1.8-4.2 4-4.2s4 1.8 4 4.2c0 1.2-1 2-2.4 2H10.4C9 17 8 16.2 8 15Z" />;
      break;
    case 'pinch':
      body = <path {...s} d="M9 3.5c2-.8 4-.8 6 0 1.4 2 1 4.4.2 6.6.8 2.4 1.2 5-.2 7.4-2 .9-4 .9-6 0-1.4-2.4-1-5 .2-7.4C8 7.9 7.6 5.5 9 3.5Z" />;
      break;
    case 'sloper':
      body = <path {...s} d="M2.5 17c.8-6.2 4.6-10 9.5-10s8.7 3.8 9.5 10c-2.4 1-5.6 1.6-9.5 1.6S4.9 18 2.5 17Z" />;
      break;
    case 'sidepull':
      body = (
        <>
          <path {...s} d="M13 3.5c2.2 1.6 3 4.6 3 8.5s-.8 6.9-3 8.5c-1.6-.4-2.4-2.6-2.4-8.5S11.4 3.9 13 3.5Z" />
          <path {...st} d="M8 12H2.8m2.2-2.4L2.6 12 5 14.4" />
        </>
      );
      break;
    case 'undercling':
      body = (
        <>
          <path {...s} d="M3.5 7c2.4-1.6 5.2-2.2 8.5-2.2S18.1 5.4 20.5 7c-.6 2.4-4 3.6-8.5 3.6S4.1 9.4 3.5 7Z" />
          <path {...st} d="M12 13v7.5m-2.4-2.2L12 20.7l2.4-2.4" />
        </>
      );
      break;
    case 'volume':
      body = (
        <>
          <path {...s} opacity=".55" d="M3 18 9 4l12 6-2 9Z" />
          <path {...s} d="M9 4 3 18l9.5-3.5Z" />
          <path {...st} strokeWidth={1} d="M9 4l3.5 10.5L21 10M12.5 14.5 19 19" />
        </>
      );
      break;
    default:
      body = (
        <>
          <path {...st} d="M4 11.5C4 7 7.6 4 12 4s8 3 8 7.5-3.6 8-8 8-8-3.5-8-8Z" strokeDasharray="2.6 2.4" />
          <path {...st} d="M10 9.6c.3-1.2 1.1-1.8 2.2-1.8 1.3 0 2.2.8 2.2 1.9 0 1.6-2.3 1.7-2.3 3.4m0 2.4v.1" />
        </>
      );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {body}
    </svg>
  );
}

/** Shared marker defs; mount once near the root of a page that uses LimbGlyph arrows. */
export function GlyphDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <marker id="arrowhead" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="3.2" markerHeight="3.2" orient="auto">
          <path d="M0 0 6 3 0 6Z" fill="#c8ef6b" />
        </marker>
      </defs>
    </svg>
  );
}
