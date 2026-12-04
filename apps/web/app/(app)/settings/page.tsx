import Link from 'next/link';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import type { AssignmentRule, PlaceAlias, Settings, Team } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { SettingsForm } from '@/components/features/settings/SettingsForm';
import { AssignmentRules } from '@/components/features/settings/AssignmentRules';
import { PlaceAliases } from '@/components/features/settings/PlaceAliases';
import { AqeelSettings, type AqeelUsage } from '@/components/features/settings/AqeelSettings';
import { T } from '@/components/T';

export default async function SettingsPage() {
  const [me, settings] = await Promise.all([getMe(), api<Settings>('/settings')]);
  const owner = me.user.role === 'owner';
  const [aliases, rules, team] = await Promise.all([
    apiMaybe<{ aliases: PlaceAlias[] }>('/settings/aliases'),
    owner ? apiMaybe<AssignmentRule[] | { rules: AssignmentRule[] }>('/settings/assignment-rules') : null,
    owner ? apiMaybe<Team>('/team') : null,
  ]);
  const usage = owner ? await apiMaybe<AqeelUsage>('/aqeel/usage') : null;
  const ruleList = Array.isArray(rules) ? rules : (rules?.rules ?? []);
  const people = (team?.users ?? []).filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.displayName }));
  return (
    <div className="page narrow">
      <PageHead title={<T>Settings</T>} lead={<T>How your company works in MARSA Spot. Everyone can read these; only the Owner can change them.</T>} />
      <SettingsForm s={settings} canEdit={owner} />
      <AqeelSettings s={settings} canEdit={owner} usage={usage} />
      {owner && <AssignmentRules rules={ruleList} people={people} />}
      <PlaceAliases aliases={aliases?.aliases ?? []} canEdit={owner} />
      <p><Link href="/settings/sanctions" className="task-link" data-testid="settings-sanctions-link"><T>Sanctions lists</T></Link></p>
      {owner && <p><Link href="/settings/email-templates" className="task-link" data-testid="settings-email-templates-link"><T>Email templates</T></Link></p>}
    </div>
  );
}
