import { api, me as getMe } from '@/lib/api';
import type { Settings } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { SettingsForm } from '@/components/features/settings/SettingsForm';
import { T } from '@/components/T';

export default async function SettingsPage() {
  const [me, settings] = await Promise.all([getMe(), api<Settings>('/settings')]);
  return (
    <div className="page narrow">
      <PageHead title={<T>Settings</T>} lead={<T>How your company works in MARSA Spot. Everyone can read these; only the Owner can change them.</T>} />
      <SettingsForm s={settings} canEdit={me.user.role === 'owner'} />
    </div>
  );
}
