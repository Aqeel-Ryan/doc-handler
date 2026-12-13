import { redirect } from 'next/navigation';
import { apiMaybe, me as getMe } from '@/lib/api';
import type { PlaceAlias } from '@/lib/types';
import { homeFor, worksRfqs } from '@/lib/roles';
import { PageHead } from '@/components/ui';
import { SettingsTabs } from '@/components/features/settings/SettingsTabs';
import { PlaceAliases } from '@/components/features/settings/PlaceAliases';
import { T } from '@/components/T';

/** A coordinator's settings: the company's place aliases (what people write for a place, and the place it means). Everything else is the Owner's (Policy) or the Admin's (set-up); they land on their own page. */
export default async function SettingsPage() {
  const me = await getMe();
  if (!worksRfqs(me.user)) redirect(me.user.role === 'owner' ? '/policy' : homeFor(me.user));
  const aliases = await apiMaybe<{ aliases: PlaceAlias[] }>('/settings/aliases');
  return (
    <div className="page">
      <SettingsTabs current="aliases" />
      <PageHead title={<T>Place aliases</T>} lead={<T>The names people write for a place, and the place each one means.</T>} tip={<T>A coordinator adds one here. A place confirmed on an RFQ is learned instead: Spot suggests it after a few agreeing confirmations (see What Spot has learned).</T>} />
      <PlaceAliases aliases={aliases?.aliases ?? []} canEdit />
    </div>
  );
}
