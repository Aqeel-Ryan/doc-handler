import { AllocateControl, type SalesManagerOption } from '@/components/features/jobs/AllocateControl';
import Link from 'next/link';
import { api, me as getMe, t as getT, getTr } from '@/lib/api';
import { InboxList, type InboxRow, type Person } from '@/components/features/inbox/InboxList';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';
import { MailHtml } from '@/components/features/inbox/MailHtml';
import { InboxSearch } from '@/components/features/inbox/InboxSearch';
import { MailboxChooser } from '@/components/features/inbox/MailboxChooser';
import { MailGrid } from '@/components/features/inbox/MailGrid';
import { DocChooser, type DocItem } from '@/components/features/inbox/DocChooser';
import { ReplyComposer } from '@/components/features/inbox/ReplyComposer';
import { mayAllocateEnquiry } from '@/lib/roles';

interface MailRow { mailbox: string; job?: { reference: string; state: 'needs_you' | 'waiting' | 'done' } | null; id: string; from: string | null; fromName: string | null; subject: string; preview: string; receivedAt: string; hasAttachments: boolean; isRead: boolean }
interface MailList { mailboxes: Array<{ id: string; address: string; provider: string; owner: string }>; mailbox: string | null; rows: MailRow[]; error: string | null; unread: number }
interface MailBody { message: { id: string; from: string | null; to: string[]; cc: string[]; date: string | null; subject: string; bodyText: string; bodyHtml: string | null; attachments: Array<{ filename: string; mimeType: string; size: number }> }; jobs: JobBrief[] }
interface JobBrief {
  id: string; reference: string; customer_name: string | null; customer_email: string | null; origin_country: string | null; origin_port: string | null; destination_country: string | null; destination_port: string | null;
  direction: string | null; mode: string | null; commodity: string | null; container_type: string | null; container_count: number | null; weight_kg: string | null; volume_cbm: string | null; incoterm: string | null;
  ready_date: string | null; required_by: string | null; stage: string; status: string; current_department: string; details: Record<string, unknown>; allocated_to_user_id?: string | null; allocated_to_name?: string | null;
  draft: { id: string; to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; created_by: string; created_at: string; kind: string; content_hash: string } | null; drafts: number; tasks: { total: number; open: number };
  quotes: Array<{ currency: string; unit_amount: string; unit: string; unit_said: string | null; total_amount: string; transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; status: string; confidence: string }>;
}
interface ItemDetail { item: InboxRow; body: string | null }

const initials = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? ['?']).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const FIELD: Record<string, string> = { weight_kg: 'Weight', volume_cbm: 'Volume', container_type: 'Container type', container_count: 'Containers', incoterm: 'Incoterm', ready_date: 'Ready date', required_by: 'Required by', origin_port: 'Origin', destination_port: 'Destination', commodity: 'Goods', mode: 'Mode' };
const pretty = (k: string) => FIELD[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
interface Open { assumptions?: Array<{ field: string; said?: string; note?: string; taken?: { label: string }; alternatives?: Array<{ label: string }> }>; ambiguities?: Array<{ field: string; said?: string; note?: string }> }
const flag = (cc: string | null) => (cc && /^[A-Za-z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');
const num = (v: string | null, unit: string) => (v == null || Number(v) === 0 ? null : `${Number(v).toLocaleString('en-GB')} ${unit}`);
const name = (r: { from: string | null; fromName: string | null }) => r.fromName || r.from || '?';

/** What is still to check on a job, as the Check list shows it: what the assistant flagged, what it assumed, what it could not read, and what is missing. Each has a state. */
function checksOf(job: JobBrief, tr: (t: string) => string): { done: Array<{ title: string; note?: string; ok: boolean }>; missing: string[] } {
  const d = (job.details ?? {}) as Record<string, unknown>;
  const oq = (d.open_questions ?? {}) as Open;
  const items: Array<{ title: string; note?: string; ok: boolean }> = [];
  for (const f of Array.isArray(d.flags) ? (d.flags as unknown[]) : []) items.push({ title: tr('Check before you send'), note: String(f), ok: false });
  for (const a of oq.assumptions ?? []) items.push({ title: `${tr('Confirm')} ${pretty(a.field).toLowerCase()}`, note: `${a.taken?.label ?? a.said} — ${a.note ?? ''}`, ok: false });
  for (const a of oq.ambiguities ?? []) items.push({ title: `${tr('Clarify')} ${pretty(a.field).toLowerCase()}`, note: `“${a.said ?? ''}” — ${a.note ?? ''}`, ok: false });
  if (job.drafts > 0) items.push({ title: tr('Read and send the drafted message'), note: `${job.drafts}`, ok: false });
  const need: Array<[string, unknown]> = [[tr('Origin'), job.origin_port], [tr('Destination'), job.destination_port], [tr('Incoterm'), job.incoterm], [tr('Goods'), job.commodity], [tr('Weight'), job.weight_kg], [tr('Container'), job.container_type ?? job.container_count]];
  if (job.mode === 'LCL') need.pop();
  return { done: items, missing: need.filter(([, v]) => v == null || v === '').map(([k]) => k) };
}

/** The Inbox: every mailbox read live ("All"), and what needs a person ("To do"); the mail, its files, the assistant's draft and the job's details side by side. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; mailbox?: string; m?: string; mb?: string; item?: string; skip?: string; j?: string; scope?: string; status?: string; doc?: string; rdoc?: string; thread?: string; reply?: string; refresh?: string }> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const tab = sp.tab === 'todo' ? 'todo' : 'all';
  const q = sp.q ?? '';
  const mine = sp.scope === 'mine';
  const closed = sp.status === 'closed';
  const keep = { scope: mine ? 'mine' : undefined, status: closed ? 'closed' : undefined, mailbox: sp.mailbox, tab };
  const qs = (o: Record<string, string | undefined>) => '/inbox?' + Object.entries({ ...keep, q: q || undefined, ...o }).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');

  // A mail opened from the list carries its mailbox in the address (`mb`), so it can be read at the same time as the list instead of after it.
  // (An address with `m` but no `mb` still works: the mailbox is then found in the list, below.)
  const openAtOnce = sp.m && sp.mb ? api<MailBody>(`/inbox/mail/message?mailbox=${sp.mb}&id=${encodeURIComponent(sp.m)}`).catch(() => null) : null;
  const [me, d, people, todo, mail] = await Promise.all([
    getMe(), getT(), api<Person[]>('/team/people'),
    api<InboxRow[]>(`/inbox/items?scope=${mine ? 'mine' : 'all'}&status=${closed ? 'closed' : 'open'}${tab === 'todo' && q ? `&q=${encodeURIComponent(q)}` : ''}`),
    api<MailList>(`/inbox/mail?${[sp.mailbox && `mailbox=${sp.mailbox}`, q && `q=${encodeURIComponent(q)}`, sp.skip && `skip=${sp.skip}`, sp.refresh === '1' && 'refresh=1'].filter(Boolean).join('&')}`),
  ]);
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => /^(ib|ic|cr|uc|bk_from_item)/.test(k))) as Record<string, string>;

  const rows = tab === 'todo' ? mail.rows.filter((r) => r.job?.state === 'needs_you') : mail.rows;
  const todoCount = todo.length + mail.rows.filter((r) => r.job?.state === 'needs_you').length;
  const mailboxId = sp.mb ?? mail.rows.find((r) => r.id === sp.m)?.mailbox ?? '';
  const open = openAtOnce ? await openAtOnce : sp.m && mailboxId ? await api<MailBody>(`/inbox/mail/message?mailbox=${mailboxId}&id=${encodeURIComponent(sp.m)}`).catch(() => null) : null;
  const itemId = tab === 'todo' && !sp.m ? sp.item ?? todo[0]?.id : undefined;
  const item = itemId ? await api<ItemDetail>(`/inbox/items/${itemId}`).catch(() => null) : null;
  const jobs = open?.jobs ?? [];
  const ji = Math.min(Math.max(0, Number(sp.j) || 0), Math.max(0, jobs.length - 1));
  const job = jobs[ji] ?? null;
  // Only the people who may allocate are sent the list of Sales managers (everyone else just sees the name).
  const managers = job && job.current_department === 'sales' && job.status === 'open' && mayAllocateEnquiry(me) ? await api<SalesManagerOption[]>('/sales/managers').catch(() => null) : null;
  const msg = open?.message ?? null;
  const files = msg?.attachments ?? [];
  const docN = sp.doc !== undefined && /^\d+$/.test(sp.doc) && Number(sp.doc) < files.length ? Number(sp.doc) : null;
  const rdocN = sp.rdoc !== undefined && /^\d+$/.test(sp.rdoc) && Number(sp.rdoc) < files.length ? Number(sp.rdoc) : null;
  const here = { m: sp.m, mb: mailboxId || undefined, j: sp.j };
  const fileUrl = (n: number, dl = false) => `/api/proxy/inbox/mail/attachment?mailbox=${mailboxId}&id=${encodeURIComponent(sp.m ?? '')}&n=${n}${dl ? '&download=1' : ''}`;
  const isViewable = (t: string) => t === 'application/pdf' || t.startsWith('image/');
  const fileItems = (key: 'doc' | 'rdoc'): DocItem[] => files.map((f, i) => ({ label: f.filename || f.mimeType, sub: `${Math.max(1, Math.round(f.size / 1024))} KB`, group: tr('Files'), href: qs({ ...here, [key]: String(i) }), current: (key === 'doc' ? docN : rdocN) === i }));
  const thread = msg ? mail.rows.filter((r) => norm(r.subject) === norm(msg.subject)) : [];
  const picked = sp.m ?? itemId;
  const base = { tab, ...(mine ? { scope: 'mine' } : {}), ...(closed ? { status: 'closed' } : {}), ...(q ? { q } : {}) } as Record<string, string>;
  const canSend = !!me?.permissions.includes('message.approve_send');
  const checks = job ? checksOf(job, tr) : null;
  const selected = (mail.mailbox ?? 'all') === 'all' ? [] : (mail.mailbox ?? '').split(',');

  const list = (
    <section className="mv-list" aria-label={tr('Mail')}>
      <header className="mv-head">
        <h1><T>Inbox</T></h1>
        {mail.mailboxes.length > 0 && <MailboxChooser boxes={mail.mailboxes} selected={selected} base={base} />}
        {mail.unread > 0 && <span className="mv-new">{mail.unread} <T>new</T></span>}
        {mail.mailboxes.length > 0 && <Link className="muted small" href={qs({ ...here, refresh: '1' })}><T>Refresh</T></Link>}
      </header>
      <div className="mv-tabs" role="tablist">
        <Link role="tab" aria-selected={tab === 'todo'} href={qs({ tab: 'todo', m: undefined, item: undefined })}><T>To do</T> <b>{todoCount}</b></Link>
        <Link role="tab" aria-selected={tab === 'all'} href={qs({ tab: 'all', m: undefined, item: undefined })}><T>All</T> <b>{mail.rows.length}{mail.rows.length >= 40 ? '+' : ''}</b></Link>
      </div>
      {tab === 'todo' && (
        <nav className="mv-filters" aria-label={tr('Filter')}>
          <Link aria-current={!mine ? 'true' : undefined} href={qs({ scope: undefined, item: undefined })}>{labels.ib_everyones}</Link>
          <Link aria-current={mine ? 'true' : undefined} href={qs({ scope: 'mine', item: undefined })}>{labels.ib_mine}</Link>
          <span aria-hidden>·</span>
          <Link aria-current={!closed ? 'true' : undefined} href={qs({ status: undefined, item: undefined })}>{labels.ib_open}</Link>
          <Link aria-current={closed ? 'true' : undefined} href={qs({ status: 'closed', item: undefined })}>{labels.ib_closed}</Link>
          <Link href="/inbox/unmet">{labels.ib_unmet_link}</Link>
        </nav>
      )}
      <InboxSearch tab={tab} initial={q} keep={{ ...(mine ? { scope: 'mine' } : {}), ...(closed ? { status: 'closed' } : {}), ...(sp.mailbox ? { mailbox: sp.mailbox } : {}) }} />
      <div className="mv-rows">
        {mail.error === 'not_connected' && <p className="mv-empty"><T>No mailbox is connected yet.</T> <Link href="/mail/connect"><T>Connect one</T></Link></p>}
        {mail.error === 'reconnect' && <p className="mv-empty"><T>The mailbox sign-in has lapsed.</T> <Link href="/mail/connect"><T>Reconnect it</T></Link></p>}
        {mail.error && !['not_connected', 'reconnect'].includes(mail.error) && <p className="mv-empty"><T>This mailbox cannot be shown here yet.</T></p>}
        {tab === 'todo' && todo.map((i) => (
          <Link key={i.id} href={qs({ item: i.id, m: undefined })} className="mv-row" aria-current={picked === i.id ? 'true' : undefined} data-testid="inbox-item" data-item-id={i.id}>
            <span className="mv-av" aria-hidden>{initials(i.from_addr ?? '?')}</span>
            <span className="mv-main">
              <span className="mv-top"><b>{i.from_addr ?? labels.ib_unknown_sender}</b><time>{when(i.created_at)}</time></span>
              <span className="mv-subj">{i.subject ?? labels.ib_no_subject}</span>
              <span className="mv-prev">{i.summary ?? i.reason}</span>
              {i.priority === 'urgent' && <span className="mv-flag"><Icon name="alert" size={14} /> {labels.ib_urgent}</span>}
            </span>
          </Link>
        ))}
        {!mail.error && rows.length === 0 && (tab === 'all' || todo.length === 0) && <p className="mv-empty">{tab === 'todo' ? (closed ? labels.ib_nothing_closed : labels.ib_nothing_waiting) : <T>No mail found.</T>}</p>}
        {rows.map((r) => (
          <Link key={`${r.mailbox}${r.id}`} href={qs({ m: r.id, mb: r.mailbox, item: undefined, doc: undefined, rdoc: undefined, reply: undefined, j: undefined })} className="mv-row" aria-current={picked === r.id ? 'true' : undefined} data-unread={r.isRead ? undefined : ''}>
            <span className="mv-av" aria-hidden>{initials(name(r))}</span>
            <span className="mv-main">
              <span className="mv-top"><b>{!r.isRead && <span className="visually-hidden">{tr('New')}: </span>}{name(r)}</b>{r.hasAttachments && <Icon name="paperclip" size={14} />}<time>{when(r.receivedAt)}</time></span>
              <span className="mv-subj">{r.subject || tr('(no subject)')}</span>
              <span className="mv-prev">{r.preview}</span>
              {r.job && <span className="mv-job-chip" data-state={r.job.state}><Icon name={r.job.state === 'needs_you' ? 'alert' : r.job.state === 'done' ? 'check' : 'clock'} size={14} />{r.job.reference}</span>}
            </span>
          </Link>
        ))}
        {tab === 'all' && mail.rows.length >= 40 && <Link className="mv-more" href={qs({ skip: String((Number(sp.skip) || 0) + 40), m: undefined })}><T>Older mail</T></Link>}
      </div>
    </section>
  );

  const read = (
    <section className="mv-read" aria-label={tr('Message')}>
      {msg && docN !== null ? (
        <>
          <header className="mv-title"><h2 dir="auto">{msg.subject || tr('(no subject)')}</h2>{job && <p>{job.drafts > 0 && <Icon name="alert" size={16} />} <Link href={`/jobs/${job.id}`} className="mv-ref">{job.reference}</Link> {job.customer_name}</p>}</header>
          <div className="mv-viewbar">
            <Link className="button" href={qs({ ...here, doc: undefined })}><Icon name="arrowLeft" size={16} /><T>Email</T></Link>
            <DocChooser title={files[docN]!.filename} items={fileItems('doc')} ariaLabel={tr('Choose document')} />
            <span className="muted small">{docN + 1} / {files.length}</span>
            <Link className="mv-step" aria-label={tr('Previous document')} aria-disabled={docN === 0} href={docN === 0 ? '#' : qs({ ...here, doc: String(docN - 1) })}>‹</Link>
            <Link className="mv-step" aria-label={tr('Next document')} aria-disabled={docN >= files.length - 1} href={docN >= files.length - 1 ? '#' : qs({ ...here, doc: String(docN + 1) })}>›</Link>
            <span style={{ marginInlineStart: 'auto' }} className="mv-viewtools"><a href={fileUrl(docN, true)} aria-label={tr('Download')} title={tr('Download')}><Icon name="archive" size={18} /></a><a href={fileUrl(docN)} target="_blank" rel="noreferrer" aria-label={tr('Open in a new tab')} title={tr('Open in a new tab')}><Icon name="arrow" size={18} /></a></span>
          </div>
          {isViewable(files[docN]!.mimeType)
            ? (files[docN]!.mimeType.startsWith('image/') ? <div className="mv-docimg"><img src={fileUrl(docN)} alt={files[docN]!.filename} /></div> : <iframe className="mv-doc" title={files[docN]!.filename} src={fileUrl(docN)} />)
            : <div className="mv-none"><Icon name="file" size={28} /><p><T>This kind of file cannot be shown here.</T></p><a className="button" href={fileUrl(docN, true)}><T>Download</T></a></div>}
        </>
      ) : msg ? (
        <div className="mv-readwrap" data-thread={sp.thread ? '' : undefined}>
          {sp.thread && (
            <nav className="mv-thread" aria-label={tr('Emails in this conversation')}>
              <div className="mv-thread-h">{thread.length} {thread.length === 1 ? tr('EMAIL') : tr('EMAILS')} · <T>NEWEST FIRST</T></div>
              {thread.map((r) => <Link key={r.id} href={qs({ m: r.id, mb: r.mailbox, thread: '1' })} aria-current={r.id === sp.m ? 'true' : undefined}><b>{name(r)}</b><time>{when(r.receivedAt)}</time><span>{r.preview}</span></Link>)}
            </nav>
          )}
          <div className="mv-readmain">
            <header className="mv-title"><h2 dir="auto">{msg.subject || tr('(no subject)')}</h2>
              {job && <p>{job.drafts > 0 ? <Icon name="alert" size={16} /> : <Icon name="check" size={16} />} <Link href={`/jobs/${job.id}`} className="mv-ref">{job.reference}</Link> {job.customer_name}</p>}</header>
            <div className="mv-sender">
              <Link className="mv-listbtn" aria-label={`${tr('Show the list of emails')}. ${thread.length} ${tr('message')} · ${files.length} ${tr('attachments')}`} aria-pressed={!!sp.thread} href={qs({ ...here, thread: sp.thread ? undefined : '1' })}><Icon name="menu" size={16} /></Link>
              <span className="mv-av" aria-hidden>{initials(msg.from ?? '?')}</span>
              <div><b>{msg.from}</b><div className="small muted"><T>to</T> {msg.to.join(', ')}{msg.cc.length ? ` · ${tr('cc')} ${msg.cc.join(', ')}` : ''}</div></div>
              <time>{when(msg.date)}</time>
              {job?.draft && <Link className="mv-reply" href={qs({ ...here, reply: '1' })} title={tr('Reply')} aria-label={tr('Reply')}><Icon name="undo" size={18} /></Link>}
              {job && !job.draft && <Link className="mv-reply" href={`/jobs/${job.id}`} title={tr('Reply from the job')} aria-label={tr('Reply from the job')}><Icon name="undo" size={18} /></Link>}
            </div>
            {files.length > 0 && <div className="mv-files">{files.map((a, i) => <Link key={i} href={qs({ ...here, doc: String(i) })} className="mv-file"><Icon name="file" size={16} />{a.filename || a.mimeType}</Link>)}</div>}
            {msg.bodyHtml ? <div className="mv-html"><MailHtml html={msg.bodyHtml} title={msg.subject} /></div> : <div className="mv-body" dir="auto">{msg.bodyText}</div>}
            {job?.draft && !sp.reply && (
              <Link className="mv-draft" href={qs({ ...here, reply: '1' })}>
                <span className="mv-draft-ic"><Icon name="edit" size={20} /></span>
                <span><b><T>Draft to</T> {job.draft.to_addrs.join(', ')}</b><span className="mv-draft-prev" dir="auto">{job.draft.body.replace(/\s+/g, ' ').slice(0, 140)}</span></span>
              </Link>
            )}
          </div>
          {job?.draft && sp.reply && (
            <ReplyComposer key={job.draft.id} draft={job.draft} who={`${tr('on')} ${msg.from ?? ''} · ${when(msg.date)}`} canSend={canSend} onClose={qs({ ...here, reply: undefined })}
              original={{ from: msg.from, date: msg.date, to: msg.to, subject: msg.subject, body: msg.bodyText }} />
          )}
        </div>
      ) : item ? (
        <>
          <header className="mv-title"><h2 dir="auto">{item.item.subject ?? labels.ib_no_subject}</h2><p className="muted">{item.item.from_addr}</p></header>
          <div className="mv-body" dir="auto">{item.body ?? item.item.summary ?? item.item.reason}</div>
        </>
      ) : <div className="mv-none"><Icon name="mail" size={28} /><p><T>Choose a mail to read it.</T></p></div>}
    </section>
  );

  const side = (
    <aside className="mv-side" aria-label={tr('Details')}>
      {job && docN === null ? (
        <>
          <div className="mv-pager">
            <DocChooser title={rdocN === null ? tr('Details') : files[rdocN]!.filename} ariaLabel={tr('Choose document')} items={[{ label: tr('Details'), href: qs({ ...here, rdoc: undefined }), current: rdocN === null }, ...fileItems('rdoc')]} />
            <span className="muted small">{(rdocN ?? -1) + 2} / {files.length + 1}</span>
            <Link aria-label={tr('Previous document')} aria-disabled={rdocN === null} href={rdocN === null ? '#' : qs({ ...here, rdoc: rdocN === 0 ? undefined : String(rdocN - 1) })}>‹</Link>
            <Link aria-label={tr('Next document')} aria-disabled={(rdocN ?? -1) >= files.length - 1} href={(rdocN ?? -1) >= files.length - 1 ? '#' : qs({ ...here, rdoc: String((rdocN ?? -1) + 1) })}>›</Link>
          </div>
          {jobs.length > 1 && <p className="small muted">{tr('Jobs named in this mail')}: {jobs.map((x, i) => <Link key={x.id} href={qs({ ...here, j: String(i) })} aria-current={i === ji ? 'true' : undefined} className="mv-ref" style={{ marginInlineEnd: 8 }}>{x.reference}</Link>)}</p>}
          {rdocN !== null ? (
            isViewable(files[rdocN]!.mimeType) ? <iframe className="mv-sidedoc" title={files[rdocN]!.filename} src={fileUrl(rdocN)} /> : <p className="muted"><T>This kind of file cannot be shown here.</T></p>
          ) : (
            <>
              <div className="mv-job"><div><h3>{job.reference}</h3>
                <p className="mv-route">{flag(job.origin_country)} {job.origin_port ?? '—'} <Icon name="arrow" size={14} /></p><p className="mv-route">{flag(job.destination_country)} {job.destination_port ?? '—'}</p></div>
                <Link className="button" href={`/jobs/${job.id}`}><T>Open</T> <Icon name="arrow" size={16} /></Link></div>
              {job.current_department === 'sales' && <AllocateControl jobId={job.id} compact current={job.allocated_to_user_id ? { user_id: job.allocated_to_user_id, name: job.allocated_to_name ?? '—' } : null} managers={managers} />}
              <p className="mv-status" data-warn={job.drafts > 0 || job.tasks.open > 0 ? '' : undefined}>
                <Icon name={job.drafts > 0 || job.tasks.open > 0 ? 'alert' : 'check'} size={18} />
                <span><b>{job.drafts > 0 ? tr('To check') : job.status === 'open' ? tr('On track') : tr('Done')}</b>
                  <span className="small muted">{job.tasks.total > 0 ? `${job.tasks.open} ${tr('of')} ${job.tasks.total} ${tr('tasks open')}` : job.drafts > 0 ? `${job.drafts} ${job.drafts === 1 ? tr('message ready to send') : tr('messages ready to send')}` : `${job.stage} · ${job.current_department}`}</span></span>
              </p>
              <h4 className="mv-h"><T>What was found in the mail</T>{typeof job.details?.confidence === 'string' && <span className="mv-conf" data-level={job.details.confidence}>{job.details.confidence === 'certain' ? tr('Sure') : job.details.confidence === 'likely' ? tr('Likely') : tr('Unsure')}</span>}</h4>
              <dl className="mv-facts">
                {([
                  [tr('Customer'), job.customer_name], [tr('Contact'), job.customer_email], [tr('Customer ref'), typeof job.details?.customer_ref === 'string' ? job.details.customer_ref : null],
                  [tr('Direction'), job.direction], [tr('Mode'), job.mode],
                  [tr('From'), [flag(job.origin_country), job.origin_port ?? job.origin_country].filter(Boolean).join(' ') || null], [tr('To'), [flag(job.destination_country), job.destination_port ?? job.destination_country].filter(Boolean).join(' ') || null],
                  [tr('Incoterm'), job.incoterm], [tr('Goods'), job.commodity], [tr('Container'), [job.container_count, job.container_type].filter(Boolean).join(' × ') || null],
                  [tr('Gross weight'), num(job.weight_kg, 'kg')], [tr('Volume'), num(job.volume_cbm, 'm³')], [tr('Ready'), job.ready_date?.slice(0, 10) ?? null], [tr('Required by'), job.required_by?.slice(0, 10) ?? null],
                  ...(Array.isArray(job.details?.ids) ? (job.details.ids as unknown[]).map((x) => (x && typeof x === 'object' ? [String((x as { kind?: string; label?: string }).label ?? (x as { kind?: string }).kind ?? tr('Number')), String((x as { value?: string }).value ?? '')] : [tr('Number'), String(x)]) as [string, string]) : []),
                ] as Array<[string, string | null]>).filter(([, v]) => v).map(([k, v], i) => <div key={`${k}${i}`} className="mv-fact"><dt>{k}</dt><dd dir="auto">{v}</dd></div>)}
              </dl>
              {checks && (
                <p className="mv-complete" data-ok={checks.missing.length === 0 ? '' : undefined}><Icon name={checks.missing.length === 0 ? 'check' : 'alert'} size={16} />
                  {checks.missing.length === 0 ? tr('Everything is in the email and attachments') : `${tr('Still missing')}: ${checks.missing.join(', ')}`}</p>
              )}
              {checks && checks.done.length > 0 && (
                <>
                  <h4 className="mv-h"><T>Check</T> <span className="mv-count">{checks.done.length}</span></h4>
                  <ul className="mv-checks">{checks.done.map((c, i) => <li key={i} data-ok={c.ok ? '' : undefined}><Icon name={c.ok ? 'check' : 'alert'} size={16} /><span><b>{c.title}</b>{c.note && <span className="small muted" dir="auto">{c.note}</span>}</span></li>)}</ul>
                </>
              )}
              {job.quotes.length > 0 && (
                <>
                  <h4 className="mv-h"><T>Received prices</T></h4>
                  <ul className="mv-notes">{job.quotes.map((q, i) => <li key={i}><b>{q.currency} {Number(q.total_amount).toLocaleString('en-GB')}</b>{q.carrier ? ` · ${q.carrier}` : ''}
                    <span className="small muted"> — {q.currency} {Number(q.unit_amount).toLocaleString('en-GB')} {q.unit_said ?? q.unit}{q.transit_days ? ` · ${q.transit_days} ${tr('days')}` : ''}{q.valid_until ? ` · ${tr('valid until')} ${q.valid_until.slice(0, 10)}` : ''}</span></li>)}</ul>
                </>
              )}
            </>
          )}
        </>
      ) : open && docN === null ? <p className="muted"><T>This mail is not linked to a job.</T></p> : null}
      {item && <InboxList items={[item.item]} people={people} meId={me?.user?.id ?? ''} meRole={me?.user?.role ?? ''} closed={closed} t={labels} panel />}
      {!open && !item && <p className="muted"><T>Details of the job a mail belongs to show here.</T></p>}
    </aside>
  );

  return <MailGrid list={list} read={read} side={docN !== null ? null : side} />;
}

/** A subject without Re:/Fw: and tags, so replies of one conversation compare equal. */
function norm(s: string) { return s.replace(/^(\s*(re|fw|fwd|aw)\s*:\s*|\s*\[[^\]]*\]\s*)+/gi, '').trim().toLowerCase(); }
