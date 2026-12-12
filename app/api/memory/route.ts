import { endpoint } from '@/lib/server/http';
import { updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const GET = endpoint(async (_, budget) => {
  const { entries, storage, pending } = await updateMemory(budget);
  return { entries, storage, pending };
});
