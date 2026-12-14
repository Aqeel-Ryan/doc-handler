'use client';
import { useEffect, useState } from 'react';
import { changeLine, countryName, daysSince, FIELD_WORDS, moodWords, PARTY_WORDS, STATUS_BADGE_WORDS, type InboxPanelRfq, type PlaceView } from '@/lib/inbox';
import { flagEmoji, READINESS_WORDS } from '@/lib/rfq';
import { Icon } from '@/components/ui';
import { T, TD, useLang, useTr } from '@/components/T';

/** A place with its flag, as the panel showed it (decision 30). */
export function PlaceLine({ p }: { p: PlaceView | null }) {
  const lang = useLang();
  const tr = useTr();
  if (!p) return <span className="muted"><T>Not given</T></span>;
  const flag = flagEmoji(p.country);
  const name = p.name ?? p.text ?? p.locode ?? '';
  return (
    <span className="place">
      {flag && <><span className="flag" aria-hidden="true">{flag}</span><span className="visually-hidden">{countryName(p.country, lang) || tr('Country')}: </span></>}
      <bdi dir="auto">{name}</bdi>
      {p.locode && <span className="small muted"> <bdi dir="ltr">({p.locode})</bdi></span>}
    </span>
  );
}

/** The route line of the pane's header. */
export function RouteLine({ p }: { p: InboxPanelRfq }) {
  const tr = useTr();
  const lang = useLang();
  const arrow = lang === 'ar' ? '←' : '→';
  return (
    <p className="panel-route" data-testid="panel-route" aria-label={tr('Route')}>
      <PlaceLine p={p.route.origin} />
      <span className="arrow" aria-hidden="true">{arrow}</span><span className="visually-hidden"> <T>to</T> </span>
      <PlaceLine p={p.route.destination} />
      {p.route.via && <span className="small muted"> · <T>via</T> <PlaceLine p={p.route.via} /></span>}
    </p>
  );
}

/**
 * "What Aqeel found" (decision 30), unchanged, folded under the pane's header: what the product holds about the RFQ, never the mail text. Mood labels come with the customer's own sentence, small, for this
 * person only. Folded by default so the step is what the pane shows first; opening it is the person's own choosing and changes nothing (decision 61).
 */
export function About({ p, children, expanded, defaultOpen }: { p: InboxPanelRfq; children?: React.ReactNode; expanded?: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!(defaultOpen || expanded));
  useEffect(() => { if (expanded) setOpen(true); }, [expanded]);
  const tr = useTr();
  const lang = useLang();
  const mood = (p.mood ?? []).filter((m) => m.sentence);
  const w = p.waiting;
  const lines: Array<{ key: string; text: string }> = [];
  if (w.customerWaitingOnUs) { const n = daysSince(w.customerWaitingOnUs.since); lines.push({ key: 'c', text: n === 0 ? tr('Customer waiting since today') : tr('Customer waiting {n|day}', { n }) }); }
  if (w.usWaitingOnCustomer) { const n = daysSince(w.usWaitingOnCustomer.since); lines.push({ key: 'u', text: n === 0 ? tr('Waiting on the customer since today') : tr('Waiting on the customer {n|day}', { n }) }); }
  if (w.usWaitingOnPartners) { const n = daysSince(w.usWaitingOnPartners.since); const c = w.usWaitingOnPartners.count; lines.push({ key: 'p', text: `${c === 1 ? tr('Waiting on 1 partner') : tr('Waiting on {n|partner}', { n: c })}${n === 0 ? '' : ` (${tr('{n|day}', { n })})`}` }); }
  if (w.usWaitingOnColleague) { const n = daysSince(w.usWaitingOnColleague.since); const c = w.usWaitingOnColleague.count; lines.push({ key: 'k', text: `${c === 1 ? tr('Waiting on a colleague') : tr('Waiting on {n} colleagues', { n: c })}${n === 0 ? '' : ` (${tr('{n|day}', { n })})`}` }); }
  const ch = p.social.changedSince;
  const h = p.social.habits;
  const arrow = lang === 'ar' ? '←' : '→';
  return (
    <details className="pane-about" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} data-testid="panel-rfq">
      <summary data-testid="pane-about-toggle"><Icon name="sparkles" size={16} /><T>What Aqeel found</T>{p.missing.length > 0 && <span className="badge quiet" aria-label={tr('Still missing')}>{p.missing.length}</span>}<Icon name="chevronDown" size={16} /></summary>
      <div className="panel-body">
        {children}
        <dl className="panel-fields" data-testid="panel-fields">
          {p.fields.map((f) => (
            <div key={f.key} className="pf" data-field={f.key} data-status={f.status}>
              <dt><TD>{FIELD_WORDS[f.key]}</TD></dt>
              <dd>
                <span className="pf-value" dir="auto">{f.value ?? <span className="muted">—</span>}</span>
                <span className={`pf-badge ${f.status}`} data-testid={`status-${f.key}`}><TD>{STATUS_BADGE_WORDS[f.status]}</TD></span>
              </dd>
            </div>
          ))}
        </dl>

        {p.missing.length > 0 && (
          <section aria-labelledby="pm-h" data-testid="panel-missing">
            <h3 id="pm-h" className="panel-sub"><T>Still missing</T></h3>
            <ul className="panel-list">
              {p.missing.map((m) => { const k = m.field.replace(/^lane\d+\./, ''); return <li key={m.field}>{READINESS_WORDS[k] ? <TD>{READINESS_WORDS[k]!}</TD> : <span dir="auto">{m.text}</span>}</li>; })}
            </ul>
          </section>
        )}

        {lines.length > 0 && (
          <ul className="panel-list waiting" data-testid="panel-waiting">
            {lines.map((l) => <li key={l.key}><Icon name="clock" size={14} /> {l.text}</li>)}
          </ul>
        )}

        {p.social.whoIsWho.length > 0 && (
          <section aria-labelledby="pw-h" data-testid="panel-who">
            <h3 id="pw-h" className="panel-sub"><T>Who is in this mail</T></h3>
            <ul className="who">
              {p.social.whoIsWho.map((x) => (
                <li key={x.address} data-role={x.role}><bdi dir="auto" title={x.address}>{x.name || x.address}</bdi> <span className={`chip who-${x.role}`}><TD>{PARTY_WORDS[x.role]}</TD></span></li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="pc-h" data-testid="panel-changed">
          <h3 id="pc-h" className="panel-sub"><T>Changed since you last looked</T></h3>
          {ch.firstLook
            ? <p className="small muted"><T>You have not opened this RFQ before.</T></p>
            : ch.events.length === 0
              ? <p className="small muted"><T>Nothing has changed.</T></p>
              : <p className="small" data-testid="changed-line">{changeLine(ch.events, lang)}</p>}
        </section>

        {(h.language || h.lanes.length > 0) && (
          <section aria-labelledby="ph-h" data-testid="panel-habits">
            <h3 id="ph-h" className="panel-sub"><T>This customer usually</T></h3>
            <ul className="panel-list">
              {h.language && <li>{h.language.value === 'ar' ? <T>Writes in Arabic</T> : h.language.value === 'en' ? <T>Writes in English</T> : <T>Writes in English and Arabic</T>}</li>}
              {h.lanes.slice(0, 2).map((l) => <li key={`${l.origin}-${l.destination}`}><T>Ships</T> <bdi dir="ltr">{l.origin}</bdi> <span aria-hidden="true">{arrow}</span><span className="visually-hidden"> <T>to</T> </span> <bdi dir="ltr">{l.destination}</bdi></li>)}
            </ul>
            <p className="small muted"><T vars={{ n: h.earlierRfqs }}>{'From {n} earlier RFQs of this customer.'}</T></p>
          </section>
        )}

        {mood.length > 0 && (
          <section aria-labelledby="pmood-h" data-testid="panel-mood">
            <h3 id="pmood-h" className="panel-sub"><T>In the customer's own words</T></h3>
            <ul className="mood">
              {mood.map((m) => (
                <li key={m.kind} data-kind={m.kind}>
                  <span className={`mood-label ${m.kind}`} data-testid={`mood-${m.kind}`}><TD>{moodWords(m.kind, m.reminderCount)}</TD></span>
                  <q className="mood-sentence" dir="auto" data-testid={`mood-sentence-${m.kind}`}>{m.sentence}</q>
                </li>
              ))}
            </ul>
            <p className="small muted"><T>From the customer's own words. Only you see this.</T></p>
          </section>
        )}
      </div>
    </details>
  );
}
