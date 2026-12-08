import { GraphStaffTransport } from '@spot/intake/staffline';
import type { WaTransport } from '@spot/intake/whatsapp';
import type { Deps } from '../../common/deps.ts';

/**
 * The transport under the STAFF line's door (packages/intake/src/staffline/door.ts sends; this only picks what carries it): a test's own fake (deps.whatsapp.transport), or Meta's Graph API (the Meta
 * stand-in outside production, round 4.5). It is never the customer line's door (the Send module's WhatsApp door), and that door is never this one.
 */
export function staffTransport(deps: Pick<Deps, 'whatsapp'>): WaTransport {
  return deps.whatsapp?.transport ?? new GraphStaffTransport();
}
