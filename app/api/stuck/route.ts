import { stuckSchema } from '@/lib/contracts';
import { endpoint, json } from '@/lib/server/http';
import { eventMeta, updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const input = await json(req, stuckSchema);
  const attempt = { ...input, ...eventMeta() };
  const { entries, storage, pending } = await updateMemory(budget, [{ action: 'stuck', input: attempt }]);
  return { id: attempt.id, times: entries.find(e => e.signature === input.signature)!.times, storage, pending };
});
