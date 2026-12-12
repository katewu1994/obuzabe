import { Footprints, Gauge, Hand, MoveVertical, Repeat2, ShieldCheck } from 'lucide-react';
import type { Goal, Mobility } from '@/lib/types';

/** Stick figure lifting a knee higher the more flexible you are. */
export function MobilityIcon({ kind }: { kind: Mobility }) {
  const knee = { stiff: [14, 17], normal: [15.5, 14.5], flexible: [17, 11.5] }[kind];
  const foot = { stiff: [17, 21], normal: [19, 18], flexible: [20.5, 13] }[kind];
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <circle cx="11" cy="4" r="2.2" fill="currentColor" />
      <path
        d={`M11 6.5v7M11 9l-4 2M11 9l4-2.5M11 13.5l-2.5 7.5M11 13.5L${knee[0]} ${knee[1]}L${foot[0]} ${foot[1]}`}
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GoalIcon({ goal }: { goal: Goal }) {
  const p = { size: 15, strokeWidth: 2 };
  switch (goal) {
    case 'fewerSteps': return <Gauge {...p} />;
    case 'closerReach': return <MoveVertical {...p} />;
    case 'goodHolds': return <Hand {...p} />;
    case 'lowerFeet': return <Footprints {...p} />;
    case 'stable': return <ShieldCheck {...p} />;
    case 'fewerMatches': return <Repeat2 {...p} />;
  }
}
