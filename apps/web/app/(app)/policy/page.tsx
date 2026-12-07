import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import type { SanctionsListsData } from '@/components/features/sanctions/sanctions';
import type { AssignmentProposal, AssignmentRule, Settings, Team } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { PolicyForm } from '@/components/features/settings/PolicyForm';
import { AssignmentRules } from '@/components/features/settings/AssignmentRules';
import { T } from '@/components/T';

/** The Owner's page: the company's policy (markup, when approval is needed, payment terms, quotation terms, working hours and holidays, assignment rules). Nobody else has it. */
export default async function PolicyPage() {
  const me = await getMe();
  if (me.user.role !== 'owner') notFound();
  const [settings, rules, team, sanctions] = await Promise.all([
    api<Settings>('/settings'),
    apiMaybe<AssignmentRule[] | { rules: AssignmentRule[]; proposals?: AssignmentProposal[] }>('/settings/assignment-rules'),
    apiMaybe<Team>('/team'),
    apiMaybe<SanctionsListsData>('/sanctions/lists'),
  ]);
  const ruleList = Array.isArray(rules) ? rules : (rules?.rules ?? []);
  const proposals = Array.isArray(rules) ? [] : (rules?.proposals ?? []);
  const people = (team?.users ?? []).filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.displayName }));
  return (
    <div className="page narrow">
      <PageHead title={<T>Policy</T>} lead={<T>How your company works in MARSA Spot. Only the Owner changes this. The Admin looks after the system.</T>} />
      {sanctions?.reviewerWarning && <p className="notice" role="status" data-testid="policy-no-reviewer"><T>Sanctions lists are loaded but no reviewer is named. A match will block sends until you name one.</T></p>}
      <PolicyForm s={settings} canEdit />
      <AssignmentRules rules={ruleList} people={people} proposals={proposals} />
      <p><Link href="/settings/email-templates" className="task-link" data-testid="settings-email-templates-link"><T>Email templates</T></Link></p>
      <p><Link href="/settings/protection" className="task-link" data-testid="settings-protection-link"><T>Partner protection document</T></Link></p>
      <p><Link href="/settings/sanctions" className="task-link" data-testid="settings-sanctions-link"><T>Sanctions reviewers</T></Link></p>
      <p><Link href="/settings/learning" className="task-link" data-testid="settings-learning-link"><T>What Spot has learned</T></Link></p>
    </div>
  );
}
