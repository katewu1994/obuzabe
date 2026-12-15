import { z } from 'zod';
import { DIR8, REACH_BUCKETS } from './planner/signature';
import { GOALS, LIMBS, ShapeSchema, type AIProvider, type MemoryEntry, type Personal, type WallPreview, type WallTruth } from './types';
import { ROUTE_IDS } from './wall';

const height = z.int().min(140).max(200);
const routeId = z.enum(ROUTE_IDS);
const ape = z.number().min(0.9).max(1.1).transform(n => Math.round(n * 100) / 100).default(1);
const mobility = z.enum(['normal', 'flexible', 'stiff']);
const signatureFields = z.tuple([z.enum(LIMBS), z.enum(DIR8), z.enum(REACH_BUCKETS),
  z.enum([...ShapeSchema.options, 'sidepull', 'undercling'])]);
export const signature = z.string().max(64).refine(s => signatureFields.safeParse(s.split('|')).success);
const mode = z.enum(['avoid', 'practice']);
export const preferenceSchema = z.strictObject({ signature, mode });
export const agentSchema = z.strictObject({
  routeId, heightCm: height, ape, mobility: mobility.default('normal'),
  goals: z.array(z.enum(GOALS)).max(GOALS.length).transform(gs => [...new Set(gs)]).default([]),
  choice: preferenceSchema.nullable().default(null),
  checkMemory: z.boolean().optional(),
});
export type AgentRequest = z.output<typeof agentSchema>;
export const compareSchema = z.strictObject({ routeId, h1: height, h2: height, ape });
export const stuckSchema = z.strictObject({
  routeId, heightCm: height, step: z.int().positive().max(20000), signature,
  holdId: z.string().min(1).max(64), reason: z.enum(['reach', 'grip', 'fear']),
});
export const sentSchema = z.strictObject({
  routeId, heightCm: height, shapes: z.array(ShapeSchema).min(1).max(ShapeSchema.options.length),
});
export const settingsSchema = z.strictObject({
  engine: z.enum(['neo4j', 'ts']), agentMode: z.enum(['llm', 'local']),
});
export const undoStuckSchema = z.strictObject({ action: z.literal('undoStuck'), id: z.string().min(1).max(128) });
export const adminSchema = z.discriminatedUnion('action', [
  undoStuckSchema,
  z.strictObject({ action: z.literal('health') }),
  z.strictObject({ action: z.literal('snapshot') }),
  z.strictObject({ action: z.literal('reset') }),
  z.strictObject({ action: z.literal('preset') }),
  z.strictObject({ action: z.literal('settings'), patch: settingsSchema.partial().refine(v => Object.keys(v).length > 0) }),
]);
export type DemoSettings = z.infer<typeof settingsSchema>;
export type Attempt = z.infer<typeof stuckSchema> & { id: string; at: string };
export type MemorySnapshot = {
  entries: MemoryEntry[]; attempts: Attempt[]; sends: number; personal: Personal; demo: DemoSettings;
  storage: 'local' | 'neo4j'; pending: boolean; agentProvider: AIProvider | null; requiresModel?: boolean;
};
export type Health = Record<'neo4j' | 'agent' | 'vision', { ok: boolean; ms: number }>;
export type MarkerProvider = AIProvider;
export const markerResultSchema = z.strictObject({
  markers: z.array(z.strictObject({
    kind: z.enum(['tape', 'grade', 'start', 'finish']),
    label: z.string().trim().min(1).max(40),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  })).max(32),
});
export type MarkerResult = z.infer<typeof markerResultSchema>;
export type VisionResult = { serverOnly?: true } & (
  | { status: 'cached'; sha256: string; autoDetected: number; manualCorrections: number; wall: WallTruth }
  | { status: 'not-analyzed'; sha256: string; markerProvider: MarkerProvider | null }
  | { status: 'analyzed'; sha256: string; wall: WallPreview; markerProvider: MarkerProvider | null });
