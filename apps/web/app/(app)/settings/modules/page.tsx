import { notFound } from 'next/navigation';
import { api, me as getMe, getTr } from '@/lib/api';
import { Card } from '@/components/ui';
import { T } from '@/components/T';
import { ModuleSwitch } from '@/components/features/settings/ModuleSwitch';

interface Mod { module: string; label: string; status: 'trial' | 'active' | 'grace' | 'off'; ends_at: string | null; trial_available: boolean }

/** Settings > Modules (Owner only): which modules are on, in which state, until when, and what else exists. The one place that mentions what is not licensed. */
export default async function ModulesPage() {
  const me = await getMe();
  if (me?.user?.role !== 'owner') notFound();
  const tr = await getTr();
  const mods = await api<Mod[]>('/settings/modules');
  const state = (m: Mod) => (m.status === 'active' ? tr('On') : m.status === 'trial' ? tr('On, in trial') : m.status === 'grace' ? tr('Ended: can be read, not changed') : tr('Not part of your plan'));
  const contains = (k: string) => (k === 'sales' ? tr('Enquiries, rate sheets, quotes and follow-ups') : k === 'ops_docs' ? tr('Document checklist and chasing, consistency checks, bookings, tracking') : k === 'customs' ? tr('Declarations, tariff, filing and audit') : k === 'transport' ? tr('Trucking, deliveries and hauliers') : tr('Charges, invoices and receivables'));
  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <>
      <div className="page-head"><h1><T>Modules</T></h1></div>
      <p className="secondary"><T>Everything else (Inbox, document reading and review, Tasks, Jobs, customers, sanctions, reports, the assistant, WhatsApp and Telegram) is always part of MARSA. Nothing is deleted when a module is off: its data stays and comes back when it is turned on again.</T></p>
      <div className="stack">
        {mods.map((m) => (
          <Card key={m.module} className="card-pad" data-testid="module-card" data-module={m.module} data-status={m.status}>
            <h2 className="card-title">{m.module === 'sales' ? tr('Sales') : m.module === 'ops_docs' ? tr('Operations & Documentation') : m.module === 'customs' ? tr('Customs') : m.module === 'transport' ? tr('Transport') : tr('Accounts')}</h2>
            <p className="secondary" style={{ margin: 0 }}>{contains(m.module)}</p>
            <p style={{ marginBlockEnd: 0 }}><b>{state(m)}</b>{m.ends_at && m.status !== 'off' ? ` · ${tr('until {date}', { date: date(m.ends_at) })}` : ''}</p>
            <ModuleSwitch module={m.module} status={m.status} trialAvailable={m.trial_available} />
          </Card>
        ))}
      </div>
      <p className="small muted" style={{ marginBlockStart: 16 }}><T>To make a module permanent, contact your MARSA account manager.</T></p>
    </>
  );
}
