// The WhatsApp STAFF LINE in the worker (round 4.4; decision 67; ALERTS-QUIET): copies of the alerts a linked coordinator or Manager switched on, only while someone still waits on them, in working time,
// 6 an hour and 30 a day. It never raises or writes an alert, never writes to a customer or a partner, and reaches neither the mail send door nor the customer line's WhatsApp door
// (apps/api/test/no-auto-send.unit.test.ts). The messages go through the staff line's own door (packages/intake/src/staffline/door.ts), to the person's own linked number only.
import type { Db } from '@spot/db';
import { dispatchStaffAll, GraphStaffTransport, purgeStaffLineAll } from '@spot/intake/staffline';
import { MemoryWaTransport, type WaTransport } from '@spot/intake/whatsapp';

/** The browser-test stack's fake of Meta (E2E_FAKE_WHATSAPP=1, never in production) keeps what it was given in memory; otherwise Meta. */
const fakeOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_WHATSAPP === '1' && env.NODE_ENV !== 'production';
const transport: WaTransport = fakeOn() ? new MemoryWaTransport() : new GraphStaffTransport();

export const staffUpdatesAll = (db: Db, now: Date = new Date()) => dispatchStaffAll(db, transport, now);
export { purgeStaffLineAll };
