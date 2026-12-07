import { redirect } from 'next/navigation';
import { me as getMe } from '@/lib/api';
import { homeFor } from '@/lib/roles';

/**
 * The RFQ board is gone (decision 63: it became the smart folders in the inbox's folder pane; decision 60: all RFQ work is in the inbox's right-hand pane). An old link or bookmark to /rfqs lands where the person
 * works now: a coordinator in the inbox, a manager on their approvals page, anyone else on their own home.
 */
export default async function RfqsPage() {
  const me = await getMe();
  redirect(homeFor(me.user));
}
