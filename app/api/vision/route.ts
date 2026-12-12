import { endpoint } from '@/lib/server/http';
import { vision } from '@/lib/server/vision';

export const runtime = 'nodejs';
export const POST = endpoint(vision);
