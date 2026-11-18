import { can, DEPARTMENT_INFO, mayDoFileWork, unlinkWhatsapp, type LinkedPerson, type Principal } from '@marsa/access';
import { viewer, withTenant, type Db } from '@marsa/db';
import { queries, type Deps } from '@marsa/module-consistency';
import { getJob, listJobs, queueCounts } from '@marsa/module-workflow';
import { parseButton, parseText, type Command } from './commands.ts';
import { webBase, type Out } from './client.ts';

/**
 * What the WhatsApp bot answers a linked person. Everything runs as that person: their role, department and shipment scope decide
 * what they see, exactly as on the web (an invisible shipment is simply "not found"). The bot reads; the only thing it changes is the
 * person's own link (unlink). Confirming values is not done in chat: the button opens the review on the web.
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const principalOf = (p: LinkedPerson): Principal => ({ kind: 'user', userId: p.userId, tenantId: p.tenantId, role: p.role, department: p.department, functions: p.functions });
const actorOf = (p: LinkedPerson) => ({ label: `user:${p.userId}`, userId: p.userId, role: p.role, functions: p.functions });
const gone: Out = { kind: 'text', text: 'That is not available to you any more.' };
const refused: Out = { kind: 'text', text: 'Your role does not allow this.' };

export const helpMessage = (p: LinkedPerson): Out => ({
  kind: 'list',
  text: `Hi ${p.displayName.split(/[ (]/)[0]}. What do you need? Choose from the list, or reply with the number:\n1. Status (open shipments)\n2. My jobs\n3. To confirm (values waiting)\n\nYou can also send a reference such as JOB-2026-0004. "unlink" disconnects this number.`,
  button: 'Options',
  rows: [
    { id: 'status', title: '1. Status', description: 'Open shipments and where they stand' },
    { id: 'jobs', title: '2. My jobs', description: 'Your queue' },
    { id: 'review', title: '3. To confirm', description: 'Values waiting for you' },
  ],
});

export const notLinked: Out = {
  kind: 'text',
  text: 'This number is not linked to a MARSA account yet. On the web, open Account, choose WhatsApp, and send me the code it shows.',
};

export async function answer(deps: Deps, person: LinkedPerson, input: { text?: string; buttonId?: string }): Promise<Out[]> {
  const cmd: Command = input.buttonId ? parseButton(input.buttonId) : parseText(input.text ?? '');
  // The same visibility as the web: every query below sees only what this person may see.
  return viewer.run({ userId: person.userId, scope: person.scope }, () => run(deps, person, cmd));
}

async function run(deps: Deps, person: LinkedPerson, cmd: Command): Promise<Out[]> {
  const principal = principalOf(person);
  switch (cmd.kind) {
    case 'help': return [helpMessage(person)];
    case 'unlink':
      await unlinkWhatsapp(deps.db, person.tenantId, person.userId);
      return [{ kind: 'text', text: 'Unlinked. This number no longer reaches MARSA. Make a new code on the Account page to link it again.' }];
    case 'jobs': return jobsList(deps, person, principal);
    case 'review': return reviewList(deps, person, principal);
    case 'shipments': return shipmentsList(deps, person, principal);
    case 'summary': return summary(deps, person, principal, cmd.id);
    case 'status': return status(deps, person, principal, cmd.arg ?? '');
    case 'open': return openLink(deps, person, principal, cmd.target, cmd.id);
    case 'values': return valuesLink(deps, person, principal, cmd.id);
    default: return [{ kind: 'text', text: 'I did not get that. Send a reference like MRS-4448, or "help" to see what I can do.' }];
  }
}

async function shipmentLine(db: Db, tenantId: string, id: string, documents: number, pending: number, openFindings: number) {
  const items = await queries.reviewItems(db, tenantId, { shipmentId: id });
  const values = items.reduce((n, i) => n + i.values.length, 0);
  const parts = [documents ? `${plural(documents - pending, 'document')} read.` : 'No documents yet.'];
  if (pending > 0) parts.push(`${pending} still being read.`);
  if (values) parts.push(`${plural(values, 'value')} to confirm on ${plural(items.length, 'document')}.`);
  else if (items.length) parts.push(`${plural(items.length, 'document')} need values typed in.`);
  parts.push(openFindings ? `${plural(openFindings, 'open problem')}.` : 'No problems.');
  return { text: parts.join(' '), toConfirm: items.length };
}

type ShipmentRow = Awaited<ReturnType<typeof queries.listShipments>>[number];

/** The summary of one shipment: a sentence, with Open shipment (and Confirm values when this person may confirm and there is something to). */
async function shipmentCard(deps: Deps, person: LinkedPerson, principal: Principal, hit: ShipmentRow): Promise<Out> {
  const s = await shipmentLine(deps.db, person.tenantId, hit.id, hit.documents, hit.pending_documents, hit.open_findings);
  const buttons = [{ id: `open:shipment:${hit.id}`, title: 'Open shipment' }];
  if (s.toConfirm && can(principal, 'finding.resolve') && mayDoFileWork(principal)) buttons.push({ id: `values:${hit.id}`, title: 'Confirm values' });
  return { kind: 'buttons', text: `${hit.reference} · ${s.text}`, buttons };
}

/** Status with no reference: every open (not archived) shipment this person can see, to pick from. */
async function shipmentsList(deps: Deps, person: LinkedPerson, principal: Principal): Promise<Out[]> {
  if (!can(principal, 'shipment.view')) return [refused];
  const all = await queries.listShipments(deps.db, person.tenantId, {});
  if (!all.length) return [{ kind: 'text', text: 'There are no open shipments.' }];
  const toConfirm = new Map<string, number>();
  for (const i of await queries.reviewItems(deps.db, person.tenantId)) toConfirm.set(i.shipment_id, (toConfirm.get(i.shipment_id) ?? 0) + i.values.length);
  const rows = all.slice(0, 10).map((s) => {
    const n = toConfirm.get(s.id) ?? 0;
    const bits = [s.party, plural(s.documents, 'document'), n ? `${n} to confirm` : s.open_findings ? plural(s.open_findings, 'problem') : 'no problems'].filter(Boolean);
    return { id: `status:${s.id}`, title: String(s.reference), description: bits.join(' · ') };
  });
  return [{
    kind: 'list', button: 'Open shipments',
    text: `${plural(all.length, 'open shipment')}${all.length > rows.length ? `, the latest ${rows.length}` : ''}. Choose one for its status${all.length > rows.length ? ', or send a reference for another' : ''}.`,
    rows,
  }];
}

async function summary(deps: Deps, person: LinkedPerson, principal: Principal, id: string): Promise<Out[]> {
  if (!can(principal, 'shipment.view')) return [refused];
  const hit = (await queries.listShipments(deps.db, person.tenantId, {})).find((s) => s.id === id);
  return [hit ? await shipmentCard(deps, person, principal, hit) : gone];
}

async function status(deps: Deps, person: LinkedPerson, principal: Principal, arg: string): Promise<Out[]> {
  if (!can(principal, 'shipment.view')) return [refused];
  const q = arg.slice(0, 60);
  const found = await queries.listShipments(deps.db, person.tenantId, { q });
  const exact = found.filter((s) => String(s.reference).toLowerCase() === q.toLowerCase());
  const hit = exact[0] ?? (found.length === 1 ? found[0] : null);
  if (hit) return [await shipmentCard(deps, person, principal, hit)];
  if (found.length > 1) {
    return [{ kind: 'text', text: `${plural(found.length, 'shipment')} match "${q}". Send one reference:\n${found.slice(0, 8).map((s) => `• ${s.reference}`).join('\n')}` }];
  }
  const jobs = can(principal, 'job.view') ? await withTenant(deps.db, person.tenantId, (tx) => listJobs(tx, actorOf(person), 'queue', { q })) : [];
  const job = jobs.find((j) => j.reference.toLowerCase() === q.toLowerCase()) ?? (jobs.length === 1 ? jobs[0] : null);
  if (job) {
    const where = DEPARTMENT_INFO[job.current_department]?.short ?? job.current_department;
    const route = [job.origin_port ?? job.origin_country, job.destination_port ?? job.destination_country].filter(Boolean).join(' → ');
    const line = [job.customer_name, route, `${where}: ${job.stage_label}`, job.status !== 'open' ? job.status : null].filter(Boolean).join(' · ');
    return [{ kind: 'buttons', text: `${job.reference} · ${line}`, buttons: [{ id: `open:job:${job.id}`, title: 'Open job' }] }];
  }
  if (jobs.length > 1) return [{ kind: 'text', text: `${plural(jobs.length, 'job')} match "${q}". Send one reference:\n${jobs.slice(0, 8).map((j) => `• ${j.reference}`).join('\n')}` }];
  return [{ kind: 'text', text: `I found nothing for "${q}". It may not exist, or it may not be one you can see.` }];
}

async function jobsList(deps: Deps, person: LinkedPerson, principal: Principal): Promise<Out[]> {
  if (!can(principal, 'job.view')) return [refused];
  const { counts, jobs } = await withTenant(deps.db, person.tenantId, async (tx) => ({
    counts: await queueCounts(tx, actorOf(person)), jobs: await listJobs(tx, actorOf(person), 'queue', { status: 'open' }),
  }));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) return [{ kind: 'text', text: 'Your queue is empty. Nothing is waiting for you.' }];
  const lines = jobs.slice(0, 8).map((j) => `• ${j.reference} · ${[j.customer_name, j.stage_label].filter(Boolean).join(' · ')}`);
  return [
    { kind: 'text', text: `${plural(total, 'open job')} in your queue${total > lines.length ? `, the latest ${lines.length}` : ''}:\n${lines.join('\n')}\n\nSend a reference to see one.` },
    { kind: 'link', text: 'Your queue on the web.', label: 'Open jobs', url: `${webBase()}/jobs` },
  ];
}

async function reviewList(deps: Deps, person: LinkedPerson, principal: Principal): Promise<Out[]> {
  if (!can(principal, 'shipment.view') || !mayDoFileWork(principal)) return [{ kind: 'text', text: 'Reviewing document values is not part of your work.' }];
  const items = await queries.reviewItems(deps.db, person.tenantId);
  if (!items.length) return [{ kind: 'text', text: 'Nothing to confirm right now.' }];
  const by = new Map<string, number>();
  for (const i of items) by.set(i.shipment_reference, (by.get(i.shipment_reference) ?? 0) + i.values.length);
  const lines = [...by].slice(0, 8).map(([ref, n]) => `• ${ref} · ${plural(n, 'value')}`);
  return [
    { kind: 'text', text: `${plural(items.length, 'document')} with something to confirm:\n${lines.join('\n')}` },
    { kind: 'link', text: 'Confirm them on the web, where you can see each document.', label: 'Confirm values', url: `${webBase()}/review` },
  ];
}

async function openLink(deps: Deps, person: LinkedPerson, principal: Principal, target: 'shipment' | 'job', id: string): Promise<Out[]> {
  if (target === 'shipment') {
    const s = can(principal, 'shipment.view') ? await queries.shipmentById(deps.db, person.tenantId, id) : null;
    return s ? [{ kind: 'link', text: `${s.reference} · The shipment on the web.`, label: 'Open shipment', url: `${webBase()}/shipments/${id}` }] : [gone];
  }
  const j = can(principal, 'job.view') ? await withTenant(deps.db, person.tenantId, (tx) => getJob(tx, actorOf(person), id)) : null;
  return j ? [{ kind: 'link', text: `${j.reference} · The job on the web.`, label: 'Open job', url: `${webBase()}/jobs/${id}` }] : [gone];
}

async function valuesLink(deps: Deps, person: LinkedPerson, principal: Principal, id: string): Promise<Out[]> {
  const s = can(principal, 'finding.resolve') && mayDoFileWork(principal) ? await queries.shipmentById(deps.db, person.tenantId, id) : null;
  return s ? [{ kind: 'link', text: `${s.reference} · Confirm its values on the web, where you can see each document.`, label: 'Confirm values', url: `${webBase()}/review?shipment=${id}` }] : [gone];
}
