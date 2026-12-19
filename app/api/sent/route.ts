import { sentRequest } from '@/lib/contracts';
import { checkedSequence } from '@/lib/server/sequence';
import { endpoint, json } from '@/lib/server/http';
import { eventMeta, updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const { trace, ...input } = await json(req, sentRequest);
  const sequence = await checkedSequence({ ...input, trace });
  const record = sequence ? { ...input, sequence, shapes: [...new Set(sequence.moves.map(m => m.shape))] } : input;
  const { sends, storage, pending } = await updateMemory(budget, [{ action: 'sent', input: { ...record, ...eventMeta() } }]);
  return { sends, storage, pending };
});
