'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { fmtDay } from '@/lib/format';
import { Card, Icon, IconDisc } from '@/components/ui';
import type { AlertKind } from '@/lib/alert-kinds';

export interface AlertData {
  id: string; kind: string; shipment_id: string | null; job_id?: string | null; created_at: string; read_at: string | null; can_restore: boolean;
  data: { reference: string; by_name: string; reason: string; deleted_at: string } & { title?: string; link?: string; kind?: string; text?: string; href?: string; report?: string; vessel?: string | null; from?: string; to?: string; delta_hours?: number; level_label?: string; request?: string; why?: string; next_cutoff_at?: string | null; verified?: boolean; department?: string; cutoff_passed?: boolean; carrier_replied?: boolean; hits?: number; sheet?: string; partner?: string; ends?: string; state?: string; lines?: number; until?: string; days?: number; warehouse?: string | null; milestone?: string; label?: string; at?: string; container?: string | null; cause?: string | null; verdict?: string; subject?: string | null; note?: string | null; handed_back?: boolean; reminders?: number };
}

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** One alert, in the person's language. Every kind has al_<kind>_title/_body in the dictionary (see lib/alert-kinds.ts and its test). Free text from the data (a reason, a subject) is shown as written. */
export function AlertRow({ a, zone, t }: { a: AlertData; zone: string; t: Record<string, string> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function act(what: 'restore' | 'read') {
    setBusy(true);
    setErr(null);
    const r = what === 'restore'
      ? await apiFetch(`/shipments/${a.shipment_id}/restore-deleted`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      : await apiFetch(`/alerts/${a.id}/read`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    if (what === 'restore') router.push(withMsg('/alerts', `${a.data.reference} restored.`));
    router.refresh();
  }
  const d = a.data;
  const ref = d.reference;
  let icon: 'clock' | 'trash' = 'clock';
  let title = '';
  let body: React.ReactNode = null;
  const link = (href: string, label: string) => <a href={href}>{label}</a>;
  switch (a.kind as AlertKind) {
    case 'mail_handed_over':
      title = fill(d.handed_back ? t.al_mail_handed_back_title! : t.al_mail_handed_over_title!, { subject: d.subject ?? t.al_no_subject! });
      body = <>{fill(t.al_mail_handed_over_body!, { from: d.from ?? t.al_unknown_sender!, note: d.note ? fill(t.al_note!, { note: d.note }) : '' })} {link('/inbox?scope=mine', t.al_open_inbox!)}</>;
      break;
    case 'chase_escalated':
      title = fill(t.al_chase_escalated_title!, { subject: d.subject ?? '…', ref, n: d.reminders ?? 2 });
      body = <>{t.al_chase_escalated_body} {link(a.job_id ? `/jobs/${a.job_id}` : '/jobs', t.al_open_job!)}</>;
      break;
    case 'late_change':
    case 'late_change_escalated': {
      const request = d.request === 'cancellation' ? t.al_req_cancellation! : t.al_req_change!;
      title = d.carrier_replied
        ? fill(t.al_late_change_carrier_title!, { ref, verdict: d.verdict && d.verdict !== 'unclear' ? fill(t.al_late_change_verdict!, { verdict: d.verdict }) : '' })
        : fill(a.kind === 'late_change_escalated' ? t.al_late_change_escalated_title! : t.al_late_change_title!, { request, ref });
      body = <>{fill(t.al_late_change_body!, {
        level: d.level_label ?? '', cutoff: d.next_cutoff_at ? fill(t.al_late_change_cutoff!, { date: fmtDay(d.next_cutoff_at, zone) }) : t.al_late_change_no_cutoff!,
        why: d.why ? ` ${d.why}.` : '', unverified: d.verified === false ? t.al_late_change_unverified! : '',
      })} {link(`/jobs/${a.job_id}`, t.al_open_job!)}</>;
      break;
    }
    case 'arrival_moved':
      title = fill(t.al_arrival_moved_title!, { ref, hours: Math.abs(d.delta_hours ?? 0), dir: (d.delta_hours ?? 0) > 0 ? t.al_later! : t.al_earlier! });
      body = <>{fill(t.al_arrival_moved_body!, { vessel: d.vessel ? `${d.vessel}: ` : '', from: d.from ? fmtDay(d.from, zone) : '?', to: d.to ? fmtDay(d.to, zone) : '?' })} {link(`/shipments/${a.shipment_id}`, t.al_open_shipment!)}</>;
      break;
    case 'customs_hold':
    case 'milestone': {
      const label = (d.milestone && t[`tm_${d.milestone}`]) || d.label || '';
      title = fill(a.kind === 'customs_hold' ? t.al_customs_hold_title! : t.al_milestone_title!, { label, ref });
      body = <>{fill(a.kind === 'customs_hold' ? t.al_customs_hold_body! : t.al_milestone_body!, {
        when: d.at ? fmtDay(d.at, zone) : '', container: d.container ? fill(t.al_container!, { container: d.container }) : '', cause: d.cause ? fill(t.al_cause!, { cause: d.cause }) : '',
      })} {link(`/shipments/${a.shipment_id}`, t.al_open_shipment!)}</>;
      break;
    }
    case 'sanctions_hit':
      title = fill(t.al_sanctions_hit_title!, { ref, hits: d.hits ?? 1 });
      body = <>{t.al_sanctions_hit_body} {link(`/shipments/${a.shipment_id}`, t.al_open_shipment!)}</>;
      break;
    case 'bonded_due':
      title = fill(t.al_bonded_due_title!, { ref, until: d.until ?? '?', days: (d.days ?? 0) < 0 ? t.al_days_overdue! : (d.days ?? 0) });
      body = <>{fill(t.al_bonded_due_body!, { warehouse: d.warehouse ?? '-' })} {a.job_id ? link(`/jobs/${a.job_id}`, t.al_open_job!) : null}</>;
      break;
    case 'rate_expiring':
      title = fill((d.state === 'expired' ? t.al_rate_expired_title : t.al_rate_expiring_title)!, { sheet: d.sheet ?? '', partner: d.partner ?? '', ends: d.ends ?? '?', days: Math.abs(d.days ?? 0) });
      body = <>{fill(t.al_rate_expiring_body!, { label: d.label ?? '', lines: d.lines ?? 0 })} {link('/rates', t.al_open_rates!)}</>;
      break;
    case 'rule_alert':
      title = fill(t.al_rule_alert_title!, { text: d.text ?? '' });
      body = <>{t.al_rule_alert_body} {d.href ? link(d.href, t.al_open!) : null}</>;
      break;
    case 'task_assigned':
      title = fill(t.al_task_assigned_title!, { title: d.title ?? '' });
      body = <>{t.al_task_assigned_body} {link(d.link ?? '/tasks', t.al_open!)}</>;
      break;
    case 'draft_ready':
      title = fill(t.al_draft_ready_title!, { ref, what: d.kind === 'payment_reminder' ? t.al_what_payment_reminder! : t.al_what_status_update! });
      body = <>{t.al_draft_ready_body} {a.job_id ? link(`/jobs/${a.job_id}`, t.al_open_job!) : null}</>;
      break;
    case 'report_ready':
      title = fill(t.al_report_ready_title!, { report: d.report ?? '' });
      body = <>{t.al_report_ready_body} {link('/insights', t.al_open!)}</>;
      break;
    case 'shipment_deleted':
    default:
      icon = 'trash';
      title = fill(t.al_shipment_deleted_title!, { by: d.by_name, ref, date: d.deleted_at ? fmtDay(d.deleted_at, zone) : '' });
      body = <>{fill(t.al_shipment_deleted_body!, { reason: d.reason })}</>;
  }
  return (
    <Card as="li" className={`waiting-row alert-row ${a.read_at ? 'is-read' : ''}`} data-kind={a.kind}>
      <IconDisc tone={a.read_at ? 'neutral' : 'need'} icon={icon} />
      <div>
        <b dir="auto">{title}</b>
        <p dir="auto">{body}</p>
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
      <span className="actions">
        {a.kind === 'shipment_deleted' && a.can_restore && <button className="button" disabled={busy} onClick={() => act('restore')}><Icon name="undo" />{t.al_restore}</button>}
        {!a.read_at && <button className="button" disabled={busy} onClick={() => act('read')}>{t.al_mark_read}</button>}
      </span>
    </Card>
  );
}

export function MarkAllRead({ disabled, label }: { disabled: boolean; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button className="button" disabled={disabled || busy} onClick={async () => {
      setBusy(true);
      await apiFetch('/alerts/read-all', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      setBusy(false);
      router.refresh();
    }}>{label}</button>
  );
}
