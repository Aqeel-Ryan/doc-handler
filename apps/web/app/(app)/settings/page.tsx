import { api, me as getMe, getTr } from '@/lib/api';
import { PurgePanel, type PurgePreview } from '@/components/features/settings/PurgePanel';
import { ToleranceRow, type ToleranceRule } from '@/components/features/settings/ToleranceRow';
import { ButtonLink, Card, EmptyState } from '@/components/ui';
import { MailboxAdmin, type MailboxRow } from '@/components/features/settings/MailboxAdmin';
import { PalletLimits } from '@/components/features/settings/PalletLimits';
import { FeatureSwitches } from '@/components/features/settings/FeatureSwitches';
import { AssistantName } from '@/components/features/settings/AssistantName';
import { T } from '@/components/T';

/** Settings by role: rule tolerances (Owner changes, Manager sees), message templates (none yet), purge (Owner). */
export default async function SettingsPage() {
  const tr = await getTr();
  const me = await getMe();
  const can = (p: string) => !!me?.permissions.includes(p);
  const isOwner = me?.user?.role === 'owner';
  const isManager = me?.user?.role === 'manager';
  const palletLimits = isOwner && can('team.manage') ? await api<{ limits: Record<string, number>; defaults: Record<string, number> }>('/settings/pallet-limits').catch(() => null) : null;
  const [switches, rules, purge, mailboxes] = await Promise.all([
    can('team.manage') ? Promise.all([api<{ enabled: boolean }>('/settings/extraction-v2'), api<{ enabled: boolean; alert_hours: number; dwell_hours: number }>('/settings/tracking')]) : Promise.resolve(null),
    can('settings.templates_rules') ? api<ToleranceRule[]>('/settings/tolerances') : Promise.resolve(null),
    can('records.purge') ? api<PurgePreview>('/purge') : Promise.resolve(null),
    can('team.manage') ? api<MailboxRow[]>('/mailboxes') : Promise.resolve(null),
  ]);
  const assistant = can('team.manage') ? await api<{ name: string; is_default: boolean }>('/assistant/settings').catch(() => null) : null;
  return (
    <>
      <div className="page-head"><h1><T>Settings</T></h1></div>
      <div className="stack">
        {assistant && <Card className="card-pad"><AssistantName name={assistant.is_default ? '' : assistant.name} /></Card>}
        {!rules && !purge && !mailboxes && <Card><EmptyState title={tr('Nothing to change here for your role.')} icon="lock" /></Card>}
        {rules && (
          <section className="panel">
            <h2><T>Rule tolerances</T></h2>
            <div className="body secondary"><T>How far values may differ across documents before MARSA calls it a problem. Defaults come from the rules; a change applies from the next check of each shipment.</T>{!isOwner && tr(' Only the Owner can change rules.')}</div>
            <div className="table-wrap"><table>
              <thead><tr><th><T>Rule</T></th><th><T>Default</T></th><th><T>For this company</T></th><th><T>Changed</T></th></tr></thead>
              <tbody>{rules.map((r) => <ToleranceRow key={`${r.id}:${r.override?.at ?? ''}`} r={r} canEdit={isOwner} />)}</tbody>
            </table></div>
          </section>
        )}
        {rules && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Message templates</T></h2>
            <p className="secondary" style={{ marginBlockEnd: 0 }}><T>Messages are written from one fixed template today, so there is nothing to edit yet.</T></p>
          </Card>
        )}
        {isOwner && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Modules</T></h2>
            <p className="secondary"><T>What is on for your company, and until when.</T></p>
            <ButtonLink href="/settings/modules"><T>See modules</T></ButtonLink>
          </Card>
        )}
        {isOwner && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Customs countries</T></h2>
            <p className="secondary"><T>Which countries you clear goods in, and each country’s rules and tariff.</T></p>
            <ButtonLink href="/settings/customs-countries"><T>Set up customs countries</T></ButtonLink>
          </Card>
        )}
        {(isOwner || isManager) && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Audit</T></h2>
            <p className="secondary"><T>What is audited after filing, the findings to resolve and the dashboard.</T></p>
            <ButtonLink href="/customs-audit"><T>Open the audit</T></ButtonLink>
          </Card>
        )}
        {isOwner && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Connections</T></h2>
            <p className="secondary"><T>Connect your TMS or ERP, settle disagreements between sources, and approve what is written back.</T></p>
            <ButtonLink href="/settings/connections"><T>Set up connections</T></ButtonLink>
          </Card>
        )}
        <Card className="card-pad">
          <h2 className="card-title"><T>Email templates</T></h2>
          <p className="secondary"><T>The wording of the emails MARSA drafts for you: your own version, the company's, or the default. Every email is still a draft you approve.</T></p>
          <ButtonLink href="/settings/email-templates"><T>Edit email templates</T></ButtonLink>
        </Card>
        {isOwner && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Document follow-ups</T></h2>
            <p className="secondary"><T>When MARSA drafts reminders for missing documents, which days are working days, public holidays, and which documents a job starts with.</T></p>
            <ButtonLink href="/settings/followups"><T>Set up follow-ups</T></ButtonLink>
          </Card>
        )}
        {me?.permissions.includes('team.manage') && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Departments</T></h2>
            <p className="secondary"><T>Choose which kinds of work share a department in your company, for example whether Documentation, Operations and Customs are one team or three.</T></p>
            <ButtonLink href="/settings/departments"><T>Set up departments</T></ButtonLink>
          </Card>
        )}
        {switches && (
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>Optional features</T></h2>
            <FeatureSwitches v2={switches[0].enabled} tracking={switches[1].enabled} alertHours={switches[1].alert_hours} dwellHours={switches[1].dwell_hours} />
          </Card>
        )}
        {palletLimits && (
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>Pallets per container</T></h2>
            <PalletLimits limits={palletLimits.limits} defaults={palletLimits.defaults} />
          </Card>
        )}
        {mailboxes && (
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>Connected mailboxes</T></h2>
            <MailboxAdmin rows={mailboxes} />
          </Card>
        )}
        {purge && (
          <section className="panel">
            <h2><T>Delete old records</T></h2>
            <PurgePanel p={purge} />
          </section>
        )}
      </div>
    </>
  );
}
