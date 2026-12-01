import { can, type Principal } from '@marsa/access';
import { viewer, withTenant } from '@marsa/db';
import { dbEntitlements, isModule, notLicensedLine } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { ALEX_TOOLS, ALEX_TOOL_MODULE, ARGS, choose, toolsFor, draftStatusReply, getJob, insight, listPurchaseInvoices, pickTool, WorkflowError, type Actor, type AlexTool, type JsonRead } from '@marsa/module-workflow';
import { alexReaderFromEnv } from '@marsa/platform';
import { mayOpenReport } from '../home/insights.controller.ts';
import { mayViewMargin } from '../../common/margin.ts';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

/**
 * Alex, the assistant in the web app. The same idea as the chat Channels layer: a FIXED set of tools, each a prepared read (or one small, named write), run AS THE PERSON (their role,
 * department, shipment scope and margin right decide what a tool can see). There is no SQL and no free-form action: the words of a question only choose a tool and fill a few
 * validated arguments (a reference, a title). Every answer says which records it used, with links. Alex can make a DRAFT (a status update) and a TASK for the person themself;
 * it can never send anything, and it never changes a setting (that is Build with Alex, which a tenant admin approves).
 */
export { ALEX_TOOLS, choose, type AlexTool };
export interface Cite { type: 'shipment' | 'job' | 'invoice' | 'task' | 'report' | 'quote'; ref: string; href: string }
export interface AlexAnswer { tool: AlexTool | 'unknown'; answer: string; citations: Cite[]; created: { kind: 'task' | 'draft'; id: string; href: string } | null; chosenBy?: 'model' | 'rules' }

/** The reader that lets the model pick the tool (Haiku, recorded or live); null means the rules choose. Replaced in tests. */
let reader: JsonRead | null | undefined;
export const setAlexReader = (r: JsonRead | null | undefined) => { reader = r; };
export const alexReader = (): JsonRead | null => (reader === undefined ? (alexReaderFromEnv() as JsonRead | null) : reader);

const HELP = 'I can look things up for you and make drafts and tasks, never send anything: where a shipment or job is (give its reference, like J-26-00042), the open problems on a shipment, the state of a quotation, the quote win rate, receivables, supplier invoice differences, your tasks. Say "remind me to …" and I make you a task, or "draft a status update for J-26-00042" and I make a draft for you to read and send. To change how MARSA is set up, use Build with the assistant.';

export async function ask(deps: Deps, req: AuthedRequest, question: string): Promise<AlexAnswer> {
  const s = req.session;
  if (!s) throw new WorkflowError('forbidden', 'Only a signed-in person can ask the assistant.');
  // The assistant only knows the tools of the modules the company has; a request that needs another one gets one plain line, never that module's data.
  const modules = await withTenant(deps.db, req.tenantId, (tx) => dbEntitlements(tx, deps.now).all());
  const { tool, args, by } = await pickTool(alexReader(), question, toolsFor(modules));
  let out: AlexAnswer;
  const need = tool === 'unknown' ? 'core' : ALEX_TOOL_MODULE[tool];
  if (tool !== 'unknown' && isModule(need) && !modules.includes(need)) out = { tool: 'unknown', answer: notLicensedLine(need), citations: [], created: null };
  else if (tool === 'unknown') out = { tool, answer: 'I can only help with your shipments, jobs, quotations, invoices and tasks, using the tools I have. Ask "what can you do?" to see them.', citations: [], created: null };
  else {
    const parsed = ARGS[tool].safeParse(args);
    if (!parsed.success) out = { tool: 'unknown', answer: 'I could not read a valid reference or title in that.', citations: [], created: null };
    else out = await viewer.run({ userId: s.userId, scope: s.scope }, () => run(deps, req, tool, parsed.data as Record<string, string>));
  }
  out.chosenBy = by;
  await withTenant(deps.db, req.tenantId, (tx) => tx.query(`INSERT INTO alex_message (tenant_id, user_id, question, tool, args, answer, citations) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [s.userId, question.slice(0, 2000), out.tool, JSON.stringify({ ...args, by }), out.answer, JSON.stringify(out.citations)]));
  return out;
}

async function run(deps: Deps, req: AuthedRequest, tool: AlexTool, args: Record<string, string>): Promise<AlexAnswer> {
  const s = req.session!;
  const a = args as Record<string, string> & { ref: string; title: string };
  const actor: Actor = workflowActor(req);
  const principal = req.principal as Principal;
  const none = (answer: string): AlexAnswer => ({ tool, answer, citations: [], created: null });
  return withTenant(deps.db, req.tenantId, async (tx): Promise<AlexAnswer> => {
    const jobByRef = async (ref: string) => { const id = (await tx.query(`SELECT id FROM job WHERE upper(reference) = upper($1)`, [ref])).rows[0]?.id as string | undefined; return id ? getJob(tx, actor, id) : null; };
    switch (tool) {
      case 'help': return none(HELP);
      case 'my_tasks': {
        const t = (await tx.query(`SELECT id, title, link FROM user_task WHERE user_id = $1 AND status = 'open' ORDER BY created_at DESC LIMIT 10`, [s.userId])).rows;
        return { tool, answer: t.length ? `You have ${t.length} open task${t.length === 1 ? '' : 's'}: ${t.map((x) => x.title).join('; ')}.` : 'You have no open tasks of your own. Your full list is on the Tasks page.', citations: t.map((x) => ({ type: 'task' as const, ref: x.title, href: x.link ?? '/tasks' })), created: null };
      }
      case 'find_shipment': {
        const sh = (await tx.query(`SELECT s.id, s.reference, s.direction, s.mode, s.origin_country, s.destination_country,
            (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id) AS documents, (SELECT count(*)::int FROM finding f WHERE f.shipment_id = s.id AND f.state = 'open' AND f.mode = 'live') AS problems,
            (SELECT kind || ' on ' || to_char(occurred_at, 'YYYY-MM-DD') FROM shipment_milestone m WHERE m.shipment_id = s.id ORDER BY occurred_at DESC LIMIT 1) AS last_milestone
          FROM shipment s WHERE upper(s.reference) = upper($1) OR upper(coalesce(s.bl_no, '')) = upper($1) OR upper(coalesce(s.booking_no, '')) = upper($1) LIMIT 1`, [a.ref])).rows[0];
        if (!sh) return none(`I could not find a shipment “${a.ref}” that you can open.`);
        return { tool, answer: `${sh.reference}: ${[sh.direction, sh.mode, [sh.origin_country, sh.destination_country].filter(Boolean).join(' → ')].filter(Boolean).join(' ')}. ${sh.documents} document${sh.documents === 1 ? '' : 's'}, ${sh.problems} open problem${sh.problems === 1 ? '' : 's'}${sh.last_milestone ? `, last milestone: ${String(sh.last_milestone).replace('_', ' ')}` : ''}.`, citations: [{ type: 'shipment', ref: sh.reference, href: `/shipments/${sh.id}` }], created: null };
      }
      case 'find_job': {
        const j = await jobByRef(a.ref);
        if (!j) return none(`I could not find a job “${a.ref}” that you can open.`);
        return { tool, answer: `${j.reference}: ${j.customer_name ?? 'no customer'}, in ${j.current_department}, step “${j.stage}”, ${j.status}.`, citations: [{ type: 'job', ref: j.reference, href: `/jobs/${j.id}` }], created: null };
      }
      case 'open_problems': {
        const rows = (await tx.query(`SELECT f.title, s.id AS sid, s.reference FROM finding f JOIN shipment s ON s.id = f.shipment_id WHERE upper(s.reference) = upper($1) AND f.state = 'open' AND f.mode = 'live' ORDER BY f.opened_at LIMIT 8`, [a.ref])).rows;
        if (!rows.length) { const ex = (await tx.query(`SELECT id FROM shipment WHERE upper(reference) = upper($1)`, [a.ref])).rows[0]; return none(ex ? `${a.ref} has no open problems.` : `I could not find a shipment “${a.ref}” that you can open.`); }
        return { tool, answer: `${rows[0].reference} has ${rows.length} open problem${rows.length === 1 ? '' : 's'}: ${rows.map((r) => r.title).join('; ')}.`, citations: [{ type: 'shipment', ref: rows[0].reference, href: `/shipments/${rows[0].sid}` }], created: null };
      }
      case 'quote_status': {
        const j = await jobByRef(a.ref);
        if (!j) return none(`I could not find a job “${a.ref}” that you can open.`);
        const q = (await tx.query(`SELECT version, status, trim(currency) AS currency, sell_amount::float8 AS sell, margin_pct::float8 AS margin, to_char(valid_until, 'YYYY-MM-DD') AS valid FROM customer_quote WHERE job_id = $1 AND status <> 'superseded' ORDER BY version DESC LIMIT 1`, [j.id])).rows[0];
        const cite: Cite[] = [{ type: 'job', ref: j.reference, href: `/jobs/${j.id}` }];
        if (!q) return { tool, answer: `${j.reference} has no quotation yet.`, citations: cite, created: null };
        const withMargin = await mayViewMargin(deps, req);
        return { tool, answer: `${j.reference}: quotation v${q.version} is ${q.status}, ${q.currency} ${q.sell.toLocaleString('en-US')}${q.valid ? `, valid until ${q.valid}` : ''}${withMargin ? `, margin ${q.margin}%` : ''}.`, citations: cite, created: null };
      }
      case 'win_rate': {
        if (!(await mayOpenReport(deps, req, 'quotes')) || !(await dbEntitlements(tx, deps.now).has('sales'))) return none('The quote report is not part of your role.');
        const r = await insight(tx, 'quotes', { actor, now: deps.now(), mayMargin: false, modules: await dbEntitlements(tx, deps.now).all() }) as { stats: { won: number; lost: number; expired: number; winRatePct: number | null } };
        return { tool, answer: r.stats.winRatePct == null ? 'No quotation has been decided yet, so there is no win rate.' : `The win rate is ${r.stats.winRatePct}%: ${r.stats.won} won, ${r.stats.lost} lost, ${r.stats.expired} expired (quotations still open are not counted).`, citations: [{ type: 'report', ref: 'Quote archive', href: '/quotes/archive' }], created: null };
      }
      case 'receivables': {
        if (!(await mayOpenReport(deps, req, 'accounts'))) return none('Receivables are for Accounts, Owners and Managers.');
        const r = await insight(tx, 'accounts', { actor, now: deps.now(), mayMargin: false, modules: await dbEntitlements(tx, deps.now).all() }) as { receivables: Array<{ bucket: string; invoices: number; outstanding: Array<{ currency: string; total: number }> }> };
        const late = r.receivables.filter((b) => b.bucket !== 'not yet due' && b.invoices);
        return { tool, answer: late.length ? `Late invoices: ${late.map((b) => `${b.invoices} ${b.bucket} (${b.outstanding.map((o) => `${o.currency} ${o.total.toLocaleString('en-US')}`).join(', ')})`).join('; ')}.` : 'No invoice is late.', citations: [{ type: 'report', ref: 'Receivables', href: '/receivables' }], created: null };
      }
      case 'invoice_differences': {
        if (!(await mayOpenReport(deps, req, 'accounts'))) return none('Supplier invoices are for Accounts, Owners and Managers.');
        const rows = (await listPurchaseInvoices(tx, {})).filter((i) => i.differing > 0 && i.status !== 'posted').slice(0, 8);
        return { tool, answer: rows.length ? `${rows.length} supplier invoice${rows.length === 1 ? '' : 's'} differ from what was agreed: ${rows.map((i) => `${i.supplier_name} ${i.invoice_no} (${i.differing} line${i.differing === 1 ? '' : 's'})`).join('; ')}.` : 'No supplier invoice waiting has a difference.', citations: rows.map((i) => ({ type: 'invoice' as const, ref: `${i.supplier_name} ${i.invoice_no}`, href: `/invoices/${i.id}` })), created: null };
      }
      case 'create_task': {
        const id = (await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, created_by) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [s.userId, a.title, `${req.actor} (via Alex)`])).rows[0].id as string;
        return { tool, answer: `Done: I added a task for you: “${a.title}”. It is on your Tasks page.`, citations: [{ type: 'task', ref: a.title, href: '/tasks' }], created: { kind: 'task', id, href: '/tasks' } };
      }
      case 'draft_status_update': {
        if (!can(principal, 'message.draft')) return none('Your role cannot draft messages.');
        const j = await jobByRef(a.ref);
        if (!j) return none(`I could not find a job “${a.ref}” that you can open.`);
        if (j.status !== 'open' || !j.customer_email) return { tool, answer: `${j.reference} is closed or has no customer email, so I did not draft anything.`, citations: [{ type: 'job', ref: j.reference, href: `/jobs/${j.id}` }], created: null };
        const row = (await tx.query(`SELECT * FROM job WHERE id = $1`, [j.id])).rows[0];
        const made = await draftStatusReply(tx, row);
        const m = (await tx.query(`SELECT id FROM job_message WHERE job_id = $1 AND kind = 'status_update' AND status = 'draft' ORDER BY created_at DESC LIMIT 1`, [j.id])).rows[0];
        return { tool, answer: made ? `I wrote a draft status update for ${j.reference}. It is NOT sent: read it on the job page and send it yourself.` : `A draft status update for ${j.reference} is already waiting. I did not make another; it is not sent.`, citations: [{ type: 'job', ref: j.reference, href: `/jobs/${j.id}` }], created: m ? { kind: 'draft', id: m.id, href: `/jobs/${j.id}` } : null };
      }
    }
  });
}
