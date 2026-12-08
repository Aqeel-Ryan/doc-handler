// THE GATEWAY THAT SENDS IMAGES AS THEY WERE BEFORE ROUND 4.1, test code only (decision 70; tools/dev/check-boundaries.mjs refuses `images: 'as-is'` outside a test/ folder).
// Text is shielded as always; images and PDF documents go as they are, with no local reading step. Its one user outside the unit tests is tools/scripts/local-read-measure.ts, which reads the
// SYNTHETIC image cases both ways (as sent before 4.1, and blacked out) to measure what the local step costs in reading quality. The product, the evals and the recording scripts never use it.
import { createGateway, type GatewayOptions, type ShieldedReader } from '../src/index.ts';

export const imagesAsIsGateway = (o: Omit<GatewayOptions, 'images'>): ShieldedReader => createGateway({ ...o, images: 'as-is' });
