import { endpoint } from '@/lib/server/http';
import { recognizeMarkers } from '@/lib/server/markers';

export const runtime = 'nodejs';
export const POST = endpoint(recognizeMarkers);
