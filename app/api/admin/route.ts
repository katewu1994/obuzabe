import { adminSchema } from '@/lib/contracts';
import { requireModel } from '@/lib/server/ai';
import { RequestError } from '@/lib/server/limits';
import { health } from '@/lib/server/health';
import { endpoint, json } from '@/lib/server/http';
import { preset, updateMemory } from '@/lib/server/memory';

export const runtime = 'nodejs';
export const POST = endpoint(async (req, budget) => {
  const input = await json(req, adminSchema);
  switch (input.action) {
    case 'undoStuck': return updateMemory(budget, [input]);
    case 'health': return health(budget);
    case 'snapshot': return updateMemory(budget);
    case 'preset': return updateMemory(budget, preset());
    case 'reset': return updateMemory(budget, [{ action: 'reset' }]);
    case 'settings':
      if (requireModel() && input.patch.agentMode === 'local') throw new RequestError(409, 'llm_required');
      return updateMemory(budget, [], input.patch);
  }
});
