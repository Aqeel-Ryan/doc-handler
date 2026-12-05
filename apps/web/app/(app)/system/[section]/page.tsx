import { notFound } from 'next/navigation';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import type { Settings } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { SystemForm, type SystemSection } from '@/components/features/settings/SystemForm';
import { AqeelSettings, type AqeelUsage } from '@/components/features/settings/AqeelSettings';
import { T } from '@/components/T';

const SECTIONS: SystemSection[] = ['domains', 'integrations', 'security', 'caps'];

/** The Admin's set-up pages: domains, integrations, security, caps (with Aqeel's switch and its usage counts). The Admin sees no RFQ, price or markup, and gets none of those fields here. */
export default async function SystemPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const me = await getMe();
  if (me.user.role !== 'admin' || !SECTIONS.includes(section as SystemSection)) notFound();
  const settings = await api<Settings>('/settings');
  const usage = section === 'caps' ? await apiMaybe<AqeelUsage>('/aqeel/usage') : null;
  const title = { domains: <T>Domains</T>, integrations: <T>Integrations</T>, security: <T>Security</T>, caps: <T>Caps</T> }[section as SystemSection];
  return (
    <div className="page narrow" data-testid={`system-${section}`}>
      <PageHead title={title} lead={<T>The Admin sets up how the system runs. The Owner sets company policy.</T>} />
      <SystemForm s={settings} section={section as SystemSection} />
      {section === 'caps' && <AqeelSettings s={settings} canEdit usage={usage} />}
    </div>
  );
}
