import { agentSchema, compareSchema } from '../contracts';
import { compareSample, readSample } from './plan';

self.onmessage = async ({ data }) => {
  try {
    if (data.kind === 'read') {
      const req = agentSchema.parse(data.input);
      self.postMessage(await readSample({ ...req, choice: null, checkMemory: false }));
    } else {
      const { routeId, h1, h2, ape } = compareSchema.parse(data.input);
      self.postMessage(await compareSample(routeId, h1, h2, ape));
    }
  } catch {
    self.postMessage(null);
  }
};
