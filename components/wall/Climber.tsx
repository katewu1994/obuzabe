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

// Widths are thousandths of height. Each path runs from 0 to 100 along
// its local y axis. Only that axis foreshortens, leaving joint caps round.
function bone(from: Vec, to: Vec, scale: number) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const angle = Math.atan2(-dx, dy) * 180 / Math.PI;
  const length = Math.hypot(dx, dy) / scale;
  const transform = `translate(${from.x} ${from.y}) rotate(${angle}) scale(${scale})`;
  return { transform, stretch: `scale(1 ${length / 100})`, length };
}

type LimbProps = {
  root: Vec;
  joint: Vec;
  end: Vec;
  scale: number;
  side: number;
  color: string;
  look: ClimberLook;
};

function Arm({ root, joint, end, scale, side, color, look }: LimbProps) {
  const upper = bone(root, joint, scale);
  const lower = bone(joint, end, scale);
  return (
    <g fill={color}>
      <g transform={upper.transform}>
        <circle r="31" fill={look.shirt} />
        <g transform={upper.stretch}>
          <path d="M-26 0H26C31 47 23 70 20 100H-20C-21 75-30 58-26 0Z" />
          <path d="M-25 40Q-21 75-15 86L-8 100H-20Q-22 76-27 48Z" fill="#25203c" opacity=".18" />
          <path d="M-31 0H31L35 42Q3 51-35 42Z" fill={look.shirt} />
          <path d="M-31 0L-18 38Q7 45 34 37L35 43Q3 52-35 43Z" fill="#202533" opacity=".18" />
        </g>
      </g>
      <g transform={lower.transform}>
        <circle r="20" />
        <g transform={lower.stretch}>
          <path d="M-20 0C-29 25-15 53-13 100H13C13 68 35 33 20 0Z" />
          <path d="M-20 0C-29 25-15 53-13 100H-6C-8 53-22 28-20 0Z" fill="#262445" opacity=".18" />
          <path d="M-15 80Q0 82 16 80L15 86Q0 88-14 86Z" fill="#fffaf2" opacity=".9" />
        </g>
      </g>
      {/* Mirrored grips leave room for both hands on the same anchor. */}
      <g transform={`translate(${end.x} ${end.y}) scale(${side * scale} ${scale})`}>
        <path d="M0 9Q-7-9 4-17Q15-24 28-17Q39-10 36 3Q33 16 16 19Q5 19 0 9Z"
          fill={shadeHex(color, .18)} stroke="#302a4a" strokeWidth="3" strokeOpacity=".35" />
        <path d="M6-12L7-5M16-15L17-7M26-13L27-7" fill="none" stroke="#423c61" strokeWidth="4" strokeLinecap="round" opacity=".35" />
      </g>
    </g>
  );
}

function Leg({ root, joint, end, scale, side, color, look }: LimbProps) {
  const thigh = bone(root, joint, scale);
  const calf = bone(joint, end, scale);
  return (
    <g fill={color}>
      <g transform={`${calf.transform} ${calf.stretch}`}>
        <path d="M-25 0C-39 38-14 56-14 100H14C12 67 40 28 25 0Z" />
        <path d="M-25 0C-39 38-14 56-14 100H-6C-4 61-26 45-19 18Q4 12 27 11L25 0Z" fill="#231f41" opacity=".22" />
      </g>
      <g transform={thigh.transform}>
        <circle r="42" fill="#41405c" />
        <g transform={thigh.stretch}>
          <path d="M-38 0H38Q39 63 25 100H-25Q-38 54-38 0Z" />
          <path d="M-42 0H42L40 54Q8 62-43 54Z" fill="#41405c" />
          <path d="M-42 0L-24 48Q4 56 40 48V55Q8 63-43 55Z" fill="#26263e" />
          <path d="M-42 46Q0 54 40 46" fill="none" stroke="#aaa8ca" strokeWidth="4" />
        </g>
        <circle cy={thigh.length} r="25" />
      </g>
      {/* Toe at the contact, heels pointing away from a shared foothold. */}
      <g transform={`translate(${end.x} ${end.y}) scale(${side * scale} ${scale})`}>
        <path d="M-17-14Q0-9 16-22L27-10Q45-6 45 8Q43 20 21 20L-12 16Q-23 13-17-14Z" fill={look.shoe} />
        <path d="M-15 8Q12 14 44 6Q43 18 19 17L-12 14Z" fill={look.ring} />
        <path d="M8-14L25-3L15 2L1-10Z" fill="#fffaf2" />
      </g>
    </g>
  );
}

const shirt = `M-42-29Q0-18 42-29L121-12Q143-7 136 25
  C124 96 91 148 96 213L104 245Q109 259 100 264
  Q0 285-100 264Q-109 258-104 245L-96 213C-91 148-124 96-136 25Q-143-7-121-12Z`;

// The back stays upright. The shoulders are at y=0 and the hip line at y=288.
const Back = memo(function Back({ look }: { look: ClimberLook }) {
  return (
    <g>
      <path d="M-109 251H109L121 314Q88 344 0 335Q-88 344-121 314Z" fill="#41405c" />
      <path d={shirt} fill={look.shirt} />
      <path d={shirt} fill="url(#shirt-shade)" />
      <path d="M-125 9Q-79-4-41-21Q-17 1 27-12Q0 13-47-5Z" fill="#fff" opacity=".45" />
      <path d="M-125 43Q-73 133-89 185L-47 230L-96 213Q-94 132-125 43ZM124 44Q86 129 95 195L47 222L75 187Q70 113 124 44ZM95 216L93 244L8 256Z" fill="#20243b" opacity=".12" />
      {/* Small two-peak print at the nape */}
      <path d="M-31 58L-6 29L1 38L-15 58ZM-7 58L12 35L32 58H18L12 51L6 58Z" fill="#23243a" opacity=".78" />
      {/* Webbing, chalk bag and rolled rim */}
      <path d="M-104 245Q0 266 104 245L105 260Q0 282-105 260Z" fill="#2b2b43" />
      <path d="M-34 263L-30 314Q-28 332 0 332Q32 332 34 314L38 263Z" fill="#212036" opacity=".5" />
      <path d="M-32 265H32L28 310Q23 322 0 322Q-23 322-28 310Z" fill="#f5bc59" />
      <path d="M20 268L17 304Q13 319-22 315Q13 331 28 310L32 268Z" fill="#cb7546" />
      <rect x="-36" y="255" width="72" height="17" rx="8" fill="#fff5d8" />
      <rect x="-10" y="286" width="20" height="10" rx="2" fill="#584055" />
      {/* Neck, collar and tousled hair */}
      <path d="M-25-68H25L30-23Q0-5-30-23Z" fill={look.limb} />
      <path d="M-26-63H26L27-40L-25-30Z" fill="#302641" opacity=".3" />
      <path d="M-42-29Q0-9 42-29Q11 9-42-29Z" fill="#282437" opacity=".6" />
      <g transform="translate(0 -95)">
        <ellipse cx="-54" cy="10" rx="11" ry="16" fill={look.limb} />
        <ellipse cx="54" cy="10" rx="11" ry="16" fill={look.limb} />
        <path d="M-53 12Q-73-21-44-44L-53-49Q-32-61-13-58L-18-68Q14-70 31-54Q59-50 60-21L66-23Q61-2 52 10L48 34L39 29Q35 48 14 55L16 48Q-15 63-42 41L-40 31L-50 35Z"
          fill={look.hair} stroke="#f6e4dc" strokeWidth="4" strokeOpacity=".25" strokeLinejoin="round" />
        <path d="M-52-4Q-49-44-6-47L-14-37Q11-48 37-30Q2-39-31-10L-26-22Z" fill="#fff" opacity=".2" />
        <path d="M-39 24Q15 44 48-6Q39 36 6 41L11 33Q-18 43-39 24Z" fill="#0e0b1c" opacity=".5" />
      </g>
    </g>
  );
});

/** Back-view flat climber. All sizes scale with height (spec 12.2). */
export const Climber = memo(function Climber(props: Props) {
  const { d, hip, hipZ, ends, contacts, moving, target, look = LOOK_LIME, lockOff, barnAxis, ghost } = props;
  const H = d.H;
  const { roots, joints } = projectBody(props);
  const scale = H / 1000;
  const shoulder = toSvg({ x: hip.x, y: hip.y + d.torso });
  const backTransform = `translate(${shoulder.x} ${shoulder.y}) scale(${scale})`;
  const limb = (l: Limb) => ({
    root: toSvg(roots[l]), joint: toSvg(joints[l]), end: toSvg(ends[l]),
    side: l[0] === 'L' ? -1 : 1, scale, look,
  });
  const armColor = (l: Limb) => lockOff === l ? '#ffb547' : moving === l ? '#e4e1ff' : look.limb;
  const legColor = (l: Limb) => moving === l ? '#d9d5ff' : shadeHex(look.limb, l === 'LF' ? -0.18 : -0.09);
  const ringR = 0.05 * H;
  const depth = hipZ === undefined ? 0 : Math.max(0, Math.min(1, (hipZ - d.dH) / (0.13 * H)));

  return (
    <g opacity={ghost ? 0.35 : 1} style={{ pointerEvents: 'none' }}>
      {/* barn-door axis (spec 6.4) */}
      {barnAxis && (
        <line
          x1={toSvg(barnAxis[0]).x} y1={toSvg(barnAxis[0]).y} x2={toSvg(barnAxis[1]).x} y2={toSvg(barnAxis[1]).y}
          stroke="#ff6b5e" strokeWidth={0.9} strokeDasharray="2.5 2" strokeLinecap="round"
        />
      )}
      {hipZ !== undefined && (
        <g transform={`translate(${hipZ * 0.23},${hipZ * 0.3})`} filter="url(#soft)" opacity={0.42 - 0.18 * depth}>
          <path d={shirt} transform={backTransform} fill="#11111e" />
        </g>
      )}
      {/* contact rings */}
      {(Object.keys(ends) as Limb[]).map((l) =>
        contacts[l] && moving !== l ? (
          <circle key={`ring-${l}`} cx={toSvg(ends[l]).x} cy={toSvg(ends[l]).y} r={ringR} fill="none" stroke={look.ring} strokeWidth={0.75} opacity={0.95} />
        ) : null,
      )}
      {target && (
        <circle cx={toSvg(target).x} cy={toSvg(target).y} r={ringR * 1.1} fill="none" stroke="#f4f1e8" strokeWidth={0.7} strokeDasharray="2 1.6" className="spin-slow" />
      )}
      <Arm {...limb('LH')} color={armColor('LH')} />
      <Arm {...limb('RH')} color={armColor('RH')} />
      <Leg {...limb('LF')} color={legColor('LF')} />
      <Leg {...limb('RF')} color={legColor('RF')} />
      {/* The torso occludes hands touching the wall in front of the chest. */}
      <g transform={backTransform}>
        <Back look={look} />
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
        <stop offset="0" stopColor="#fff" stopOpacity=".25" />
        <stop offset=".42" stopColor="#fff" stopOpacity="0" />
        <stop offset="1" stopColor="#232037" stopOpacity=".23" />
      </linearGradient>
    </defs>
  );
}
