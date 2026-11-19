import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import { dbEntitlements, MODULE_LABEL, MODULES, type ModuleName } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { recordDenial, Need } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';
import { loadTasks } from './tasks.controller.ts';

interface Kpi { label: string; value: number; href?: string }
interface Action { label: string; href: string; primary?: boolean }

const ACTIONS: Record<ModuleName, Action[]> = {
  inbox: [{ label: 'Mail that needs a person', href: '/inbox', primary: true }, { label: 'Requests MARSA does not cover', href: '/inbox/unmet' }, { label: 'Unmatched mail', href: '/mail/unmatched' }, { label: 'Connect a mailbox', href: '/account#mailbox' }],
  documents: [{ label: 'Add a shipment', href: '/shipments/new', primary: true }, { label: 'Review', href: '/review' }, { label: 'All shipment files', href: '/shipments' }],
  bookings: [{ label: 'Bookings', href: '/bookings', primary: true }, { label: 'Jobs in Transport', href: '/jobs' }, { label: 'Hauliers', href: '/hauliers' }],
  quotes: [{ label: 'New enquiry', href: '/jobs/new', primary: true }, { label: 'Freight partners', href: '/partners' }, { label: 'Destination tariff', href: '/tariff' }],
  customs: [{ label: 'Jobs in Customs', href: '/jobs', primary: true }, { label: 'Destination tariff', href: '/tariff' }],
  tracking: [{ label: 'Live tracking', href: '/tracking', primary: true }],
  invoices: [{ label: 'Receivables', href: '/receivables', primary: true }, { label: 'Jobs in Accounts', href: '/jobs' }],
  insights: [],
};

const count = async (tx: { query: (q: string) => Promise<{ rows: Array<{ n: unknown }> }> }, sql: string) => Number((await tx.query(sql)).rows[0]?.n ?? 0);

/** One home page per module: its own numbers, its queue and its main actions. Only for a module the company has. */
@Platform()
@Controller()
export class ModuleHomeController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('shipment.view')
  @Get('modules/:code/home')
  async home(@Req() req: AuthedRequest, @Param('code') code: string) {
    if (!(MODULES as readonly string[]).includes(code)) throw new NotFoundException();
    const module = code as ModuleName;
    const on = await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has(module));
    if (!on) {
      await recordDenial(this.deps, req, `module.${module}`, { reason: 'module_not_licensed' });
      throw new ForbiddenException('This is not part of your plan.');
    }
    const { tasks } = await loadTasks(this.deps, req);
    const mine = tasks.filter((t) => t.module === module);
    const kpis = await withTenant(this.deps.db, req.tenantId, async (tx): Promise<Kpi[]> => {
      switch (module) {
        case 'documents': return [
          { label: 'Open problems', value: await count(tx, `SELECT count(*) AS n FROM finding WHERE state = 'open' AND mode = 'live'`), href: '/today' },
          { label: 'Documents to check', value: await count(tx, `SELECT count(*) AS n FROM review_task WHERE state = 'open'`), href: '/review' },
          { label: 'Shipment files', value: await count(tx, `SELECT count(*) AS n FROM shipment WHERE archived_at IS NULL AND NOT is_retrospective`), href: '/shipments' },
        ];
        case 'inbox': return [
          { label: 'Mail waiting for a person', value: await count(tx, `SELECT count(*) AS n FROM inbound_triage WHERE status = 'open'`), href: '/inbox' },
          { label: 'Mailboxes connected', value: await count(tx, `SELECT count(*) AS n FROM mailbox WHERE status = 'connected'`), href: '/account#mailbox' },
        ];
        case 'quotes': return [
          { label: 'Open enquiries and quotes', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'sales'`), href: '/jobs' },
          { label: 'Messages ready to send', value: await count(tx, `SELECT count(*) AS n FROM job_message WHERE status = 'draft'`), href: '/jobs' },
          { label: 'Sent, no reply yet', value: await count(tx, `SELECT count(*) AS n FROM job_message WHERE status = 'sent' AND replied_at IS NULL`), href: '/jobs' },
          { label: 'Quotes accepted', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'won'`) },
        ];
        case 'bookings': return [
          { label: 'Bookings to review', value: await count(tx, `SELECT count(*) AS n FROM booking WHERE status IN ('draft', 'needs_info')`), href: '/bookings' },
          { label: 'Ready to book', value: await count(tx, `SELECT count(*) AS n FROM booking WHERE status = 'ready'`), href: '/bookings?tab=ready' },
          { label: 'Jobs in Transport', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'transport'`), href: '/jobs' },
          { label: 'Haulage orders', value: await count(tx, `SELECT count(*) AS n FROM transport_order`) },
        ];
        case 'customs': return [
          { label: 'Jobs in Customs', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'customs'`), href: '/jobs' },
          { label: 'Declarations being prepared', value: await count(tx, `SELECT count(*) AS n FROM customs_declaration WHERE status IN ('draft', 'ready')`) },
          { label: 'Filed, awaiting release', value: await count(tx, `SELECT count(*) AS n FROM customs_declaration WHERE status = 'submitted'`) },
          { label: 'Held for inspection', value: await count(tx, `SELECT count(*) AS n FROM customs_declaration WHERE status = 'inspection'`) },
        ];
        case 'invoices': return [
          { label: 'Jobs in Accounts', value: await count(tx, `SELECT count(*) AS n FROM job WHERE status = 'open' AND current_department = 'accounts'`), href: '/jobs' },
          { label: 'Invoices to issue', value: await count(tx, `SELECT count(*) AS n FROM customer_invoice WHERE status = 'draft'`) },
          { label: 'Issued, not paid', value: await count(tx, `SELECT count(*) AS n FROM customer_invoice WHERE status = 'issued'`), href: '/receivables' },
        ];
        default: return [];
      }
    });
    return {
      module, label: MODULE_LABEL[module], kpis,
      counts: { needs_you: mine.filter((t) => t.tab === 'needs_you').length, waiting: mine.filter((t) => t.tab === 'waiting').length, ready: mine.filter((t) => t.tab === 'ready').length },
      tasks: mine.slice(0, 12), actions: ACTIONS[module],
    };
  }
}
