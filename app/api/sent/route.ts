import { sentSchema } from '@/lib/contracts';
import { endpoint, json } from '@/lib/server/http';
import { eventMeta, updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const input = await json(req, sentSchema);
  const { sends, storage, pending } = await updateMemory(budget, [{ action: 'sent', input: { ...input, ...eventMeta() } }]);
  return { sends, storage, pending };
});
