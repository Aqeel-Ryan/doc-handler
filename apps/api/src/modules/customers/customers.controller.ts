import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { isCountryCode, normaliseCountry, withTenant, type Tx } from '@spot/db';
import { audit, duplicateMarks, flagDuplicatesFor, markNotDuplicate } from '@spot/kernel';
import { can, canEditCustomer, canSetAccountOwner } from '@spot/access';
import { screenCustomer } from '@spot/sanctions/service';
import { customerTermsOf, noteCustomerNameEdit, paymentTermsOn, saveCustomerTerms, TERMS_COLUMNS, TermsError } from '@spot/intake/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f-]{36}$/i;
export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim();
/** The refusals of a read-only customer: plain words, listed in the web's server strings. */
export const READ_ONLY_CUSTOMER = 'Only this customer’s account owner can change it.';
export const ACCOUNT_OWNER_RULE = 'Only the account owner hands the account to another coordinator. A coordinator can make themselves the account owner of a customer that has none.';
const contactSchema = z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().toLowerCase().email().optional(), phone: z.string().trim().max(40).optional() });

/** The customers that may be the same company as each one (open marks only), shown as "Possible duplicate of ...". READ-ONLY: the marks are written when a customer or contact is saved and by the daily worker pass. */
async function withDuplicateMarks<T extends { id: string }>(tx: Tx, rows: T[]): Promise<Array<T & { possibleDuplicates: Array<{ id: string; name: string; reason: string }> }>> {
  const marks = await duplicateMarks(tx, 'customer', rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, possibleDuplicates: (marks.get(r.id) ?? []).map((m) => ({ id: m.id, name: m.name, reason: m.reason })) }));
}

type Who = { id: string; role: string; alsoCoordinator?: boolean };
/** The account owner who still counts: a person who has left (deactivated) is no account owner, so any coordinator may change the customer and take the account. */
const effectiveOwner = (r: Record<string, any>): string | null => (r.account_owner_id && r.owner_status === 'active' ? r.account_owner_id : null);
async function shape(tx: Tx, rows: Array<Record<string, any>>, who: Who) {
  const termsOn = await paymentTermsOn(tx);   // switched off: no credit field in any answer
  const ids = rows.map((r) => r.id);
  const contacts = ids.length ? (await tx.query(`SELECT id, customer_id, name, email, phone FROM customer_contact WHERE customer_id = ANY($1::uuid[]) ORDER BY name`, [ids])).rows : [];
  return rows.map((r) => ({
    id: r.id, name: r.name, country: r.country, language: r.language, accountOwner: effectiveOwner(r) ? { id: r.account_owner_id, name: r.owner_name } : null,
    ...(termsOn ? { paymentTerms: customerTermsOf(r) } : {}),
    // what the reader may do here (the server checks again on every change)
    canEdit: canEditCustomer(who, effectiveOwner(r)), canTakeOwnership: !effectiveOwner(r) && canSetAccountOwner(who, null, who.id), canSetTerms: can(who as never, 'policy.manage'),
    contacts: contacts.filter((k) => k.customer_id === r.id).map((k) => ({ id: k.id, name: k.name, email: k.email, phone: k.phone })),
  }));
}
const SELECT = `SELECT c.*, ${TERMS_COLUMNS}, u.display_name AS owner_name, u.status AS owner_status FROM customer c LEFT JOIN app_user u ON u.id = c.account_owner_id AND u.tenant_id = c.tenant_id`;

@Controller('customers')
export class CustomersController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Customers are read by the people who work RFQs and by the Owner (who sets standing terms). A Manager and the Admin do not see them. */
  private mayRead(req: AuthedRequest) { if (!can(req.session, 'customer.work') && !can(req.session, 'policy.manage')) throw forbidden('You cannot see customers.'); }

  @Get()
  async list(@Req() req: AuthedRequest, @Query('q') q?: string) {
    this.mayRead(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const term = (q ?? '').trim();
      const rows = term
        ? (await tx.query(`${SELECT} WHERE c.name_norm LIKE $1 OR c.id IN (SELECT customer_id FROM customer_contact WHERE email ILIKE $2 OR name ILIKE $2) ORDER BY c.name LIMIT 50`, [`%${normName(term)}%`, `%${term}%`])).rows
        : (await tx.query(`${SELECT} ORDER BY c.name LIMIT 200`)).rows;
      const shaped = await shape(tx, rows, req.session);
      return withDuplicateMarks(tx, shaped);
    });
  }

  @Get(':id')
  async one(@Req() req: AuthedRequest, @Param('id') id: string) {
    this.mayRead(req);
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = (await tx.query(`${SELECT} WHERE c.id = $1`, [id])).rows;
      if (!r.length) throw notFound();
      return (await withDuplicateMarks(tx, await shape(tx, r, req.session)))[0];
    });
  }

  /** A person says two customers are NOT the same company: recorded with who and when, and the pair is never marked again. Nothing is merged or changed. */
  @Post(':id/not-duplicate') @HttpCode(200)
  async notDuplicate(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'customer.work')) throw forbidden('You cannot change customers.');
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ otherId: z.string().uuid() }).strict(), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await markNotDuplicate(tx, 'customer', req.session.id, id, b.otherId))) throw notFound();
      await audit(tx, { actor: req.actor, action: 'customer.not_duplicate', entity: 'customer', entityId: id, data: { other: b.otherId } });
      return { ok: true };
    });
  }

  @Post() @HttpCode(201)
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'customer.work')) throw forbidden('You cannot create customers.');
    const b = parse(z.object({ name: z.string().trim().min(1).max(200), country: z.preprocess(normaliseCountry, z.string().refine(isCountryCode, 'That is not a country code (two letters, for example QA).')).optional(), language: z.enum(['en', 'ar', 'both']).optional(), contacts: z.array(contactSchema).max(20).optional() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const norm = normName(b.name);
      if ((await tx.query(`SELECT 1 FROM customer WHERE name_norm = $1`, [norm])).rowCount) throw new Coded(409, 'exists', 'A customer with that name already exists.');
      const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, country, language, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`, [b.name, norm, b.country ?? null, b.language ?? 'en', req.actor])).rows[0].id as string;
      const emailsGiven = (b.contacts ?? []).map((k) => k.email).filter((e): e is string => !!e);
      if (new Set(emailsGiven).size !== emailsGiven.length) throw new Coded(409, 'duplicate_email', 'Two of the contacts have the same email address. Each address is kept once per customer.');
      for (const k of b.contacts ?? []) await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, phone, created_by, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'typed')`, [id, k.name, k.email ?? null, k.phone ?? null, req.actor]);
      await audit(tx, { actor: req.actor, action: 'customer.created', entity: 'customer', entityId: id, data: { name: b.name } });
      await flagDuplicatesFor(tx, 'customer', id);   // marks a customer that looks like another (nothing is merged)
      await screenCustomer(tx, req.actor, id, 'create'); // a name check against the loaded lists; a possible match opens a review
      return { id };
    });
  }

  @Patch(':id')
  async patch(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ name: z.string().trim().min(1).max(200).optional(), country: z.preprocess(normaliseCountry, z.string().refine(isCountryCode, 'That is not a country code (two letters, for example QA).')).nullable().optional(), language: z.enum(['en', 'ar', 'both']).optional(), accountOwnerId: z.string().uuid().nullable().optional(),
      paymentTerms: z.object({
      kind: z.enum(['advance', 'on_delivery', 'credit']).nullable().optional(), days: z.number().nullable().optional(), creditLimit: z.number().nullable().optional(),
      creditCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullable().optional(), note: z.string().max(1000).nullable().optional(), reviewOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }).strict().optional() }).strict(), body);
    if (b.paymentTerms !== undefined && !can(req.session, 'policy.manage')) throw forbidden('Only the Owner sets a customer’s payment terms.');
    const { paymentTerms: termsOnly, ...otherFields } = b;
    const touchesCustomer = Object.keys(otherFields).length > 0;
    if (touchesCustomer && !can(req.session, 'customer.work')) throw forbidden(READ_ONLY_CUSTOMER);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const before = (await tx.query(`SELECT name, country, language, account_owner_id, (SELECT a.status FROM app_user a WHERE a.id = customer.account_owner_id) AS owner_status FROM customer WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!before) throw notFound();
      // the Owner sets standing terms only; the rest of the customer is the coordinators' (the account owner's, or anyone's while there is none)
      if (touchesCustomer && !canEditCustomer(req.session, effectiveOwner(before))) throw forbidden(READ_ONLY_CUSTOMER);
      if (b.accountOwnerId !== undefined && b.accountOwnerId !== effectiveOwner(before) && !canSetAccountOwner(req.session, effectiveOwner(before), b.accountOwnerId)) throw forbidden(ACCOUNT_OWNER_RULE);
      if (b.accountOwnerId && !(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`, [b.accountOwnerId])).rowCount) throw new Coded(422, 'unknown_user', 'Choose an active coordinator.');
      const set: string[] = []; const vals: unknown[] = [];
      const add = (c: string, v: unknown) => { if (v !== undefined) { set.push(`${c} = $${vals.length + 2}`); vals.push(v); } };
      add('name', b.name); if (b.name) add('name_norm', normName(b.name)); add('country', b.country); add('language', b.language); add('account_owner_id', b.accountOwnerId);
      if (set.length) await tx.query(`UPDATE customer SET ${set.join(', ')} WHERE id = $1`, [id, ...vals]);
      if (b.name && b.name !== before.name) { await noteCustomerNameEdit(tx, req.actor, id, b.name); await flagDuplicatesFor(tx, 'customer', id); }   // a recommended name that is edited later is a correction (decision 46)
      if (b.paymentTerms !== undefined) {
        const t = b.paymentTerms;
        if (t.creditCurrency && !(await tx.query(`SELECT 1 FROM ref_currency WHERE code = $1`, [t.creditCurrency])).rowCount) throw new Coded(400, 'invalid', 'That is not a currency code (three letters, for example USD).');
        await saveCustomerTerms(tx, req.actor, id, { kind: t.kind ?? null, days: t.days ?? null, creditLimit: t.creditLimit ?? null, creditCurrency: t.creditCurrency ?? null, note: t.note ?? null, reviewOn: t.reviewOn ?? null })
          .catch((e: unknown) => { if (e instanceof TermsError) throw e.code === 'not_found' ? notFound() : new Coded(e.code === 'off' ? 422 : 400, e.code === 'off' ? 'terms_off' : 'invalid', e.message); throw e; });
      }
      const plain = otherFields; void termsOnly;
      await audit(tx, { actor: req.actor, action: b.name && b.name !== before.name ? 'customer.renamed' : 'customer.changed', entity: 'customer', entityId: id, data: { before, after: plain } });
      if (b.accountOwnerId !== undefined && b.accountOwnerId !== before.account_owner_id) {
        await audit(tx, { actor: req.actor, action: 'customer.account_owner_changed', entity: 'customer', entityId: id, data: { from: before.account_owner_id, to: b.accountOwnerId } });
      }
      if (b.name && b.name !== before.name) await screenCustomer(tx, req.actor, id, 'rename');
      return { ok: true };
    });
  }

  @Post(':id/contacts') @HttpCode(201)
  async addContact(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'customer.work')) throw forbidden(READ_ONLY_CUSTOMER);
    if (!UUID.test(id)) throw notFound();
    const b = parse(contactSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const c = (await tx.query(`SELECT account_owner_id, (SELECT a.status FROM app_user a WHERE a.id = customer.account_owner_id) AS owner_status FROM customer WHERE id = $1`, [id])).rows[0];
      if (!c) throw notFound();
      if (!canEditCustomer(req.session, effectiveOwner(c))) throw forbidden(READ_ONLY_CUSTOMER);
      if (b.email && (await tx.query(`SELECT 1 FROM customer_contact WHERE customer_id = $1 AND email = $2`, [id, b.email])).rowCount) throw new Coded(409, 'duplicate_email', 'This customer already has a contact with that email address.');
      const cid = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, phone, created_by, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'typed') RETURNING id`, [id, b.name, b.email ?? null, b.phone ?? null, req.actor])).rows[0].id;
      await flagDuplicatesFor(tx, 'customer', id);
      await audit(tx, { actor: req.actor, action: 'customer.contact_added', entity: 'customer', entityId: id, data: { contactId: cid, name: b.name, email: b.email ?? null } });
      return { id: cid };
    });
  }
}
