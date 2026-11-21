import { createHash } from 'node:crypto';
import { withTenant } from '@marsa/db';
import type { ChannelContext } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { countRequest } from '@marsa/module-workflow';

/** The meter for chat: a message counts once (by the provider's message id) and only when it is processed into work (files, a booking). A held one is answered, not read. */
export const chatMeter = (deps: Deps): NonNullable<ChannelContext['meter']> => (person, msg) =>
  withTenant(deps.db, person.tenantId, (tx) => countRequest(tx, { kind: 'chat', dedupeKey: createHash('sha256').update(`chat:${msg.kind}:${msg.providerMessageId}`).digest('hex') }, deps.now())).then((r) => r.process);
