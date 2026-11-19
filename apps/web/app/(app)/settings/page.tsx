import { api, me as getMe } from '@/lib/api';
import { PurgePanel, type PurgePreview } from '@/components/features/settings/PurgePanel';
import { ToleranceRow, type ToleranceRule } from '@/components/features/settings/ToleranceRow';
import { ButtonLink, Card, EmptyState } from '@/components/ui';
import { MailboxAdmin, type MailboxRow } from '@/components/features/settings/MailboxAdmin';
import { SandboxControl } from '@/components/features/settings/SandboxControl';
import { FeatureSwitches } from '@/components/features/settings/FeatureSwitches';

/** Settings by role: rule tolerances (Owner changes, Manager sees), message templates (none yet), purge (Owner). */
export default async function SettingsPage() {
  const me = await getMe();
  const can = (p: string) => !!me?.permissions.includes(p);
  const isOwner = me?.user?.role === 'owner';
  const [switches, rules, purge, mailboxes] = await Promise.all([
    can('team.manage') ? Promise.all([api<{ enabled: boolean }>('/settings/extraction-v2'), api<{ enabled: boolean; alert_hours: number }>('/settings/tracking')]) : Promise.resolve(null),
    can('settings.templates_rules') ? api<ToleranceRule[]>('/settings/tolerances') : Promise.resolve(null),
    can('records.purge') ? api<PurgePreview>('/purge') : Promise.resolve(null),
    can('team.manage') ? api<MailboxRow[]>('/mailboxes') : Promise.resolve(null),
  ]);
  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <div className="stack">
        {!rules && !purge && !mailboxes && <Card><EmptyState title="Nothing to change here for your role." icon="lock" /></Card>}
        {rules && (
          <section className="panel">
            <h2>Rule tolerances</h2>
            <div className="body secondary">How far values may differ across documents before MARSA calls it a problem. Defaults come from the rules; a change applies from the next check of each shipment.{!isOwner && ' Only the Owner can change rules.'}</div>
            <div className="table-wrap"><table>
              <thead><tr><th>Rule</th><th>Default</th><th>For this company</th><th>Changed</th></tr></thead>
              <tbody>{rules.map((r) => <ToleranceRow key={`${r.id}:${r.override?.at ?? ''}`} r={r} canEdit={isOwner} />)}</tbody>
            </table></div>
          </section>
        )}
        {rules && (
          <Card className="card-pad">
            <h2 className="card-title">Message templates</h2>
            <p className="secondary" style={{ marginBlockEnd: 0 }}>Messages are written from one fixed template today, so there is nothing to edit yet.</p>
          </Card>
        )}
        {me?.permissions.includes('team.manage') && (
          <Card className="card-pad">
            <h2 className="card-title">Departments</h2>
            <p className="secondary">Choose which kinds of work share a department in your company, for example whether Documentation, Operations and Customs are one team or three.</p>
            <ButtonLink href="/settings/departments">Set up departments</ButtonLink>
          </Card>
        )}
        {me?.permissions.includes('team.manage') && (
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Sending: Sandbox or Live</h2>
            <SandboxControl sandbox={me.sandbox} />
          </Card>
        )}
        {switches && (
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Optional features</h2>
            <FeatureSwitches v2={switches[0].enabled} tracking={switches[1].enabled} alertHours={switches[1].alert_hours} />
          </Card>
        )}
        {mailboxes && (
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Connected mailboxes</h2>
            <MailboxAdmin rows={mailboxes} />
          </Card>
        )}
        {purge && (
          <section className="panel">
            <h2>Delete old records</h2>
            <PurgePanel p={purge} />
          </section>
        )}
      </div>
    </>
  );
}
