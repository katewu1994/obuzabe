import { stuckRequest } from '@/lib/contracts';
import { checkedSequence } from '@/lib/server/sequence';
import { endpoint, json } from '@/lib/server/http';
import { eventMeta, updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const { trace, ...input } = await json(req, stuckRequest);
  const sequence = await checkedSequence({ ...input, trace });
  const attempt = { ...input, ...eventMeta(), ...(sequence && { sequence }) };
  const { entries, storage, pending } = await updateMemory(budget, [{ action: 'stuck', input: attempt }]);
  return { id: attempt.id, times: entries.find(e => e.signature === input.signature)!.times, storage, pending };
});
