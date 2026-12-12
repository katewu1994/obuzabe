'use client';

import { memo } from 'react';
import { projectBody, type BodyFrame } from './projection';
import type { Limb, Vec } from '@/lib/types';
import { toSvg } from '@/lib/wall';

export type ClimberLook = { shirt: string; limb: string; hair: string; shoe: string; ring: string };
export const LOOK_LIME: ClimberLook = { shirt: '#c8ef6b', limb: '#b8b3ec', hair: '#2e2430', shoe: '#2a2836', ring: '#c8ef6b' };
export const LOOK_CORAL: ClimberLook = { shirt: '#ffb38a', limb: '#9fd4f5', hair: '#3a2a1f', shoe: '#272b36', ring: '#ffb38a' };

type Props = BodyFrame & {
  moving?: Limb | null;
  target?: Vec | null;
  look?: ClimberLook;
  lockOff?: Limb | null;
  barnAxis?: [Vec, Vec] | null;
  ghost?: boolean;
};

const STROKE = { upperArm: 0.05, foreArm: 0.04, thigh: 0.065, shank: 0.05 };

/** Back-view flat climber. All sizes scale with height (spec 12.2). */
export const Climber = memo(function Climber(props: Props) {
  const { d, hip, hipZ, ends, contacts, moving, target, look = LOOK_LIME, lockOff, barnAxis, ghost } = props;
  const H = d.H;
  const sc = { x: hip.x, y: hip.y + d.torso };
  const { roots, joints } = projectBody(props);
  const { LH: sL, RH: sR, LF: hL, RF: hR } = roots;
  const { LH: eL, RH: eR, LF: kL, RF: kR } = joints;

  const P = (v: Vec) => toSvg(v);
  const seg = (a: Vec, b: Vec, w: number, color: string, key: string) => {
    const p = P(a), q = P(b);
    return <line key={key} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={color} strokeWidth={w * H} strokeLinecap="round" />;
  };
  const limbColor = (l: Limb) => (moving === l ? '#e4e1ff' : look.limb);
  const legColor = (l: Limb) => (moving === l ? '#d9d5ff' : shadeHex(look.limb, l === 'LF' ? -0.18 : -0.09));
  const armColor = (l: Limb) => (lockOff === l ? '#ffb547' : limbColor(l));

  // torso: rounded trapezoid from shoulder line to hip line
  const tw = d.shoulderW * 1.02, bw = d.hipW * 1.12;
  const top = P({ x: sc.x, y: sc.y + 0.012 * H });
  const waist = P(hip);
  const bot = P({ x: hip.x, y: hip.y - 0.015 * H });
  const half = bw / 2;
  const r = 0.03 * H;
  const torso = `M${top.x - tw / 2 + r},${top.y}
    L${top.x + tw / 2 - r},${top.y} Q${top.x + tw / 2},${top.y} ${top.x + tw / 2 - 0.004 * H},${top.y + r}
    L${bot.x + half},${bot.y - r * 0.4} Q${bot.x + half},${bot.y} ${bot.x + half - r * 0.6},${bot.y}
    L${bot.x - half + r * 0.6},${bot.y} Q${bot.x - half},${bot.y} ${bot.x - half},${bot.y - r * 0.4}
    L${top.x - tw / 2 + 0.004 * H},${top.y + r} Q${top.x - tw / 2},${top.y} ${top.x - tw / 2 + r},${top.y}Z`;
  const headR = 0.06 * H;
  const head = P({ x: sc.x, y: sc.y + 0.035 * H + headR });
  const ringR = 0.05 * H;
  const depth = hipZ === undefined ? 0 : Math.max(0, Math.min(1, (hipZ - d.dH) / (0.13 * H)));

  return (
    <g opacity={ghost ? 0.35 : 1} style={{ pointerEvents: 'none' }}>
      {/* barn-door axis (spec 6.4) */}
      {barnAxis && (
        <line
          x1={P(barnAxis[0]).x} y1={P(barnAxis[0]).y} x2={P(barnAxis[1]).x} y2={P(barnAxis[1]).y}
          stroke="#ff6b5e" strokeWidth={0.9} strokeDasharray="2.5 2" strokeLinecap="round"
        />
      )}
      {hipZ !== undefined && (
        <path d={torso} transform={`translate(${hipZ * 0.23},${hipZ * 0.3})`}
          fill="#11111e" opacity={0.42 - 0.18 * depth} filter="url(#soft)" />
      )}
      {/* contact rings */}
      {(Object.keys(ends) as Limb[]).map((l) =>
        contacts[l] && moving !== l ? (
          <circle key={`ring-${l}`} cx={P(ends[l]).x} cy={P(ends[l]).y} r={ringR} fill="none" stroke={look.ring} strokeWidth={0.75} opacity={0.95} />
        ) : null,
      )}
      {target && (
        <circle cx={P(target).x} cy={P(target).y} r={ringR * 1.1} fill="none" stroke="#f4f1e8" strokeWidth={0.7} strokeDasharray="2 1.6" className="spin-slow" />
      )}
      {/* Fingers and toes touch the exact anchor. The two palms and heels
          extend to opposite sides, including when a second limb joins. */}
      <g>
        {seg(sL, eL, STROKE.upperArm, armColor('LH'), 'ual')}
        {seg(eL, ends.LH, STROKE.foreArm, shadeHex(armColor('LH'), -0.09), 'fal')}
        {seg(sR, eR, STROKE.upperArm, armColor('RH'), 'uar')}
        {seg(eR, ends.RH, STROKE.foreArm, shadeHex(armColor('RH'), -0.09), 'far')}
      </g>
      {(['LH', 'RH'] as const).map((l) => (
        <circle key={l} cx={P(ends[l]).x + (l === 'LH' ? -1 : 1) * 0.02 * H} cy={P(ends[l]).y}
          r={0.021 * H} fill={moving === l ? '#f3f1ff' : shadeHex(look.limb, 0.15)} />
      ))}
      {/* legs */}
      {seg(hL, kL, STROKE.thigh, legColor('LF'), 'tl')}
      {seg(kL, ends.LF, STROKE.shank, shadeHex(legColor('LF'), -0.12), 'sl')}
      {seg(hR, kR, STROKE.thigh, legColor('RF'), 'tr')}
      {seg(kR, ends.RF, STROKE.shank, shadeHex(legColor('RF'), -0.12), 'sr')}
      {(['LF', 'RF'] as const).map((l) => {
        const p = P(ends[l]);
        const dir = l === 'LF' ? -1 : 1;
        return (
          <g key={l}>
            <ellipse cx={p.x + dir * 0.027 * H} cy={p.y} rx={0.03 * H} ry={0.019 * H} fill={look.shoe} />
            <ellipse cx={p.x + dir * 0.027 * H} cy={p.y + 0.01 * H} rx={0.026 * H} ry={0.006 * H} fill={look.ring} opacity={0.9} />
          </g>
        );
      })}
      {/* shorts */}
      <rect x={waist.x - (d.hipW * 1.2) / 2} y={waist.y - 0.009 * H} width={d.hipW * 1.2} height={0.07 * H}
        rx={0.018 * H} fill="#2b2c3a" />
      {/* The torso occludes hands touching the wall in front of the chest. */}
      <g>
        <path d={torso} fill={look.shirt} />
        <path d={`M${top.x},${top.y + 0.02 * H} L${bot.x},${bot.y - 0.01 * H}`} stroke="#000" strokeOpacity={0.12} strokeWidth={0.008 * H} strokeLinecap="round" />
        <path d={torso} fill="url(#shirt-shade)" opacity={0.4} />
        {/* chalk bag */}
        <rect x={bot.x - 0.03 * H} y={bot.y - 0.025 * H} width={0.06 * H} height={0.05 * H} rx={0.014 * H} fill="#f0cf73" />
        <rect x={bot.x - 0.032 * H} y={bot.y - 0.03 * H} width={0.064 * H} height={0.012 * H} rx={0.006 * H} fill="#f6f3ea" />
        {/* head (back view: mostly hair) */}
        <rect x={head.x - 0.016 * H} y={head.y + headR * 0.6} width={0.032 * H} height={0.04 * H} rx={0.01 * H} fill="#e9b99a" />
        <circle cx={head.x - headR * 0.92} cy={head.y + headR * 0.1} r={headR * 0.22} fill="#e2ad8d" />
        <circle cx={head.x + headR * 0.92} cy={head.y + headR * 0.1} r={headR * 0.22} fill="#e2ad8d" />
        <circle cx={head.x} cy={head.y} r={headR} fill={look.hair} />
        <path d={`M${head.x - headR * 0.55},${head.y - headR * 0.55} Q${head.x},${head.y - headR * 1.05} ${head.x + headR * 0.6},${head.y - headR * 0.5}`} stroke="#fff" strokeOpacity={0.14} strokeWidth={0.012 * H} fill="none" strokeLinecap="round" />
      </g>
    </g>
  );
});

export function shadeHex(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(amt > 0 ? v + (255 - v) * amt : v * (1 + amt)));
  return `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function ClimberDefs() {
  return (
    <defs>
      <linearGradient id="shirt-shade" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#000" stopOpacity="0" />
        <stop offset="0.55" stopColor="#000" stopOpacity="0" />
        <stop offset="1" stopColor="#000" stopOpacity="0.5" />
      </linearGradient>
    </defs>
  );
}
