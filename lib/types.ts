import { z } from 'zod';
import { validDirection, validScale } from './vision/calibration';

/** Spec 4.2 — all coordinates are cm, origin bottom-left, y up. */
export const ShapeSchema = z.enum(['jug', 'pocket', 'crimp', 'foothold', 'pinch', 'sloper', 'volume', 'unknown']);
export type Shape = z.infer<typeof ShapeSchema>;

export const GripSchema = z.enum(['pull', 'sidepull', 'undercling']);
export type Grip = z.infer<typeof GripSchema>;

/** The eight base types shown to people (spec 4.3) plus volume / unknown. */
export type HoldType = Exclude<Shape, never> | 'sidepull' | 'undercling';

export const VecSchema = z.object({ x: z.number(), y: z.number() });
export type Vec = z.infer<typeof VecSchema>;

export const UsageSchema = z.enum(['hand', 'foot', 'both']);
export type Usage = z.infer<typeof UsageSchema>;

export const HoldSchema = z.object({
  id: z.string().min(1).max(64),
  sourceId: z.string().optional(),
  center: VecSchema,
  w: z.number().positive(),
  h: z.number().positive(),
  outline: z.array(VecSchema).optional(),
  shape: ShapeSchema,
  grip: GripSchema,
  usage: UsageSchema,
  handPoint: VecSchema,
  footPoint: VecSchema,
  loadDir: z.number().nullable(),
  isStart: z.boolean(),
  isTop: z.boolean(),
});
export type Hold = z.infer<typeof HoldSchema>;

export const RouteFileSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.object({ ja: z.string(), en: z.string() }),
  color: z.string(),
  grade: z.string().optional(),
  wall: z.object({ widthCm: z.number().positive(), heightCm: z.number().positive(), angleDeg: z.literal(90) }),
  startMode: z.enum(['one-hand', 'two-hand']),
  holds: z.array(HoldSchema).min(4),
  annotation: z.object({ pxPerCm: z.number().positive(), photo: z.string(), annotatedAt: z.string() }),
}).superRefine(({ annotation, wall, holds, startMode }, ctx) => {
  const error = (message: string, ...path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
  if (!validScale(annotation, wall)) error('Expected 2–30 px/cm', 'annotation', 'pxPerCm');
  const starts = holds.filter(h => h.isStart).length, tops = holds.filter(h => h.isTop).length;
  if (starts !== (startMode === 'one-hand' ? 1 : 2)) error('Start count does not match start mode', 'startMode');
  if (tops < 1 || tops > 2) error('Expected one or two top holds', 'holds');
  if (holds.filter(h => h.usage !== 'hand').length < 4) error('At least four footholds required', 'holds');
  const ids = new Set<string>();
  holds.forEach((h, i) => {
    if (ids.has(h.id) || /[|>,:]/.test(h.id)) error('Duplicate or invalid hold id', 'holds', i, 'id');
    ids.add(h.id);
    if ((h.isStart || h.isTop) && (h.usage === 'foot' || (h.isStart && h.isTop)))
      error('Start and top must be distinct hand holds', 'holds', i);
    if (h.shape === 'foothold' && h.usage !== 'foot') error('Foothold must be foot-only', 'holds', i, 'usage');
    if (!validDirection(h.grip, h.loadDir)) error('Invalid body direction for grip', 'holds', i, 'loadDir');
    for (const p of [h.center, h.handPoint, h.footPoint, ...h.outline ?? []]) {
      if (p.x < 0 || p.y < 0 || p.x > wall.widthCm || p.y > wall.heightCm) {
        error('Coordinate outside wall', 'holds', i);
        break;
      }
    }
    for (const key of ['handPoint', 'footPoint'] as const) {
      if (Math.abs(h[key].x - h.center.x) > h.w / 2 + 5 || Math.abs(h[key].y - h.center.y) > h.h / 2 + 5)
        error('Contact point outside hold', 'holds', i, key);
    }
  });
});
export type RouteFile = z.infer<typeof RouteFileSchema>;

/** A hold of the whole wall (pre-analyzed + human-checked), used to draw the simulated wall. */
export const WallHoldSchema = z.object({
  id: z.string(),
  route: z.string().nullable(),
  routeHoldId: z.string().nullable(),
  color: z.string(),
  shape: ShapeSchema,
  center: VecSchema,
  w: z.number(),
  h: z.number(),
  outline: z.array(VecSchema),
  manual: z.boolean(),
  pcaDeg: z.number(),
});
export type WallHold = z.infer<typeof WallHoldSchema>;

const WallGeometrySchema = z.object({
  photo: z.string(),
  sha256: z.string(),
  calibrated: z.boolean().optional(),
  pxPerCm: z.number().positive(),
  originPx: VecSchema,
  wall: z.object({ widthCm: z.number().positive(), heightCm: z.number().positive() }),
  stats: z.object({ autoDetected: z.number(), manualCorrections: z.number() }),
  holds: z.array(WallHoldSchema),
});
export const WallTruthSchema = WallGeometrySchema.refine(data =>
  data.calibrated !== false && validScale(data, data.wall), { path: ['pxPerCm'], message: 'Expected 2–30 px/cm' });
// Pixel-only previews have no registered holds and cannot be exported as a checked wall.
export const WallPreviewSchema = z.union([WallTruthSchema, WallGeometrySchema.extend({
  calibrated: z.literal(false), photo: z.literal('preview'), pxPerCm: z.literal(1),
  detector: z.enum(['full', 'balanced', 'compact', 'opencv']).optional(),
  holds: z.array(WallHoldSchema.extend({
    route: z.null(), routeHoldId: z.null(), manual: z.literal(false),
    detectionScore: z.number().min(0).max(1).optional(),
    shapeScore: z.number().min(0).max(1).optional(),
    outlineSource: z.enum(['mask-rcnn', 'grabcut', 'box', 'contrast']).optional(),
  })),
})]);
export type WallPreview = z.infer<typeof WallPreviewSchema>;
export type WallTruth = z.infer<typeof WallTruthSchema>;

/** Spec 11.5 */
export type Limb = 'LH' | 'RH' | 'LF' | 'RF';
export const LIMBS: readonly Limb[] = ['LH', 'RH', 'LF', 'RF'];
/** A foot on the mat has a coordinate, never a route hold ID. */
export type Ground = { x: number; y: 0 };
export type Pose = {
  holds: { LH: string; RH: string; LF: string | Ground; RF: string | Ground };
  hip: Vec; hipZ: number;
};

/** LH, RH, LF, RF in that order. Loads are estimated fractions at release. */
export type LimbValues = [number, number, number, number];

export type Step = {
  index: number;
  /** Estimated grip demand on the stationary hands, left then right. */
  supportGrips?: [number, number];
  motion?: { loads: LimbValues; angles: LimbValues };
  movingLimb: Limb | null;
  from: string | null;
  to: string | null;
  before: Pose;
  /** Last four-contact position before lifting the moving limb. */
  load?: Pick<Pose, 'hip' | 'hipZ'>;
  /** First contact at the destination, before shifting weight onto it. */
  transitionHip: Vec | null;
  transitionHipZ: number | null;
  mobNeed: number;
  strain: number;
  strainJoint: 'hip' | 'knee' | 'shoulder' | 'elbow';
  hipOut: number;
  after: Pose;
  signature: string | null;
  reachRatio: number;
  matches?: { mode: 'avoid' | 'practice'; weight: number };
  isKey: boolean;
  coordination?: { barnDoor: number; lockOff: number; stanceWidth: number };
};

export type AIProvider = 'nebius';

/** Index follows playback, including nonpositive indices for moves off the mat. */
export type Crux = {
  index: number;
  factor: 'reach' | 'swing' | 'support' | 'strain' | 'lock' | 'grip' | 'step';
};

export type Beta = {
  /** Carry the user's explicit ranking objective through motion refinement. */
  stable?: boolean;
  /** Preserve the arm span used by the planner during replay. */
  ape?: number;
  motion?: { cost: number; improvement: number };
  betaId: string;
  routeId: string;
  heightCm: number;
  /** Ground pose and foot placements through the settled start (index 0).
   * Numbered climbing moves and training records still begin at 1. */
  entry: Step[];
  steps: Step[];
  metrics: {
    crux: Crux | null;
    /** Graph loads include setup. A move can trigger both reach and swing. */
    peakBand: number;
    warningCount: number;
    demandingMoves: number[];
    fatigue: { cost: number; peak: [number, number]; recovery: number[] };
    steps: number;
    maxReach: number;
    maxStrain: number;
    armExtension: number;
    mobNeed: number;
    matches: number;
    avoidHits: number[];
    practiceHits: number[];
    handStreak: number;
    barnDoorSteps: number[];
    lockOffSteps: number[];
  };
  engine: 'neo4j' | 'ts';
  policy: 'llm' | 'local';
  provider?: AIProvider;
  totalCost: number;
  handSequence: string[];
};

export type CandidateSummary = {
  betaId: string;
  repeat?: { index: number; hold: string };
  crux: Crux | null;
  demandingMoves: number;
  steps: number;
  totalCost: number;
  maxReach: number;
  matches: number;
  avoidHits: number;
  practiceHits: number;
  recommended: boolean;
};

export type ToolSource = 'nebius' | 'server' | 'neo4j' | 'local';
export type AgentEvent =
  | { type: 'plan'; text: { ja: string; en: string } }
  | { type: 'tool_call'; name: string; source: ToolSource; args: unknown }
  | { type: 'tool_result'; name: string; source: ToolSource; summary: { ja: string; en: string }; hints?: string[] }
  | { type: 'beta'; beta: Beta }
  | { type: 'candidates'; items: CandidateSummary[]; betas: Beta[] }
  | { type: 'explanation'; stepIndex: number; ja: string; en: string; refs: string[] }
  | { type: 'fallback'; scope: 'agent' | 'engine' | 'memory' | 'motion'; reason: string }
  | { type: 'done'; timingMs: number; requests: number; memory?: MemoryMatch }
  | { type: 'error'; message: string; requests: number; retryAfter?: number };

export type StuckReason = 'reach' | 'grip' | 'fear' | 'footwork';
export type Mobility = 'stiff' | 'normal' | 'flexible';
export const MOBILITY_VALUE: Record<Mobility, 0.8 | 1 | 1.2> = { stiff: 0.8, normal: 1.0, flexible: 1.2 };

export type Goal = 'fewerSteps' | 'closerReach' | 'fewerMatches' | 'lowerFeet' | 'goodHolds' | 'stable';
export const GOALS: readonly Goal[] = ['fewerSteps', 'closerReach', 'goodHolds', 'lowerFeet', 'stable', 'fewerMatches'];

export type Weights = {
  step: number; reach: number; hip: number; match: number; highFoot: number; grip: number;
  cross: number; avoid: number; barn: number; lock: number; stance: number; strain: number; hipOut: number;
};

export const DEFAULT_WEIGHTS: Weights = {
  step: 1.0, reach: 1.0, hip: 0.5, match: 0.3, highFoot: 0.5, grip: 1.0,
  cross: 0.5, avoid: 3.0, barn: 1.5, lock: 0.8, stance: 0.6, strain: 1, hipOut: 0.5,
};

export type Personal = {
  experience?: import('./planner/experience').Experience;
  reachMult: Record<string, number>;
  gripMult: Partial<Record<Shape, number>>;
  fear: number;
  mobility: number;
};

export type MemoryEntry = {
  signature: string;
  times: number;
  reasons: StuckReason[];
  routes: string[];
  mode: 'avoid' | 'practice' | null;
  lastStep: number;
  lastHoldId: string;
};

export type MemoryMatch = { entry: MemoryEntry; steps: number[] };

export type ClimbSetup = {
  routeId: string;
  heightCm: number;
  ape: number;
  mobility: Mobility;
  goals: Goal[];
};
