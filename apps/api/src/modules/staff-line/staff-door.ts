import { GraphStaffTransport } from '@spot/intake/staffline';
import { MemoryWaTransport, type WaTransport } from '@spot/intake/whatsapp';
import type { Deps } from '../../common/deps.ts';

/**
 * The transport under the STAFF line's door (packages/intake/src/staffline/door.ts sends; this only picks what carries it): a test's own fake (deps.whatsapp.transport), the browser stack's fake
 * (E2E_FAKE_WHATSAPP=1, never in production), or Meta. It is never the customer line's door (the Send module's WhatsApp door), and that door is never this one.
 */
export const fakeStaffWhatsApp = new MemoryWaTransport();
const fakeOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_WHATSAPP === '1' && env.NODE_ENV !== 'production';
export function staffTransport(deps: Pick<Deps, 'whatsapp'>): WaTransport {
  return deps.whatsapp?.transport ?? (fakeOn() ? fakeStaffWhatsApp : new GraphStaffTransport());
}
