import { preferenceSchema } from '@/lib/contracts';
import { endpoint, json } from '@/lib/server/http';
import { updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const input = await json(req, preferenceSchema);
  const { storage, pending } = await updateMemory(budget, [{ action: 'preference', input }]);
  return { ...input, storage, pending };
});
