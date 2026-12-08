import { afterAll, describe, expect, it } from 'vitest';
import { buildDictionary, EXPORT_CLASSES, loadDescriptions, loadExportClasses } from '../src/index.ts';
import { closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';

// THE GATE (decision 47): no column of the data ships without a plain-English description and an export class. A migration that adds a column adds its COMMENT and its two JSON entries (docs/records/DATA-DICTIONARY.md).
afterAll(closeDbs);

describe('every table and column is described and classed', () => {
  it('every table has a comment, and every column has a comment in the database', async () => {
    const { tables, rows } = await buildDictionary(ownerDb());
    expect(tables.length).toBeGreaterThan(80);
    expect(tables.filter((t) => !t.description.trim()).map((t) => t.table), 'tables with no COMMENT ON TABLE').toEqual([]);
    expect(rows.filter((r) => !r.description.trim()).map((r) => `${r.table}.${r.column}`), 'columns with no COMMENT ON COLUMN: add the comment to your migration (pnpm dictionary:sql prints it)').toEqual([]);
  });

  it('every column has an entry in descriptions.json and an export class in export-classes.json, and neither file names a column that does not exist', async () => {
    const { tables, rows } = await buildDictionary(ownerDb());
    const desc = loadDescriptions(), cls = loadExportClasses();
    const real = new Set(rows.map((r) => `${r.table}.${r.column}`));
    expect(rows.filter((r) => !desc.columns[`${r.table}.${r.column}`]?.d?.trim()).map((r) => `${r.table}.${r.column}`), 'columns not described in packages/db/dictionary/descriptions.json').toEqual([]);
    expect(rows.filter((r) => !cls.classes[`${r.table}.${r.column}`]).map((r) => `${r.table}.${r.column}`), 'columns with no export class in packages/db/dictionary/export-classes.json').toEqual([]);
    expect(tables.filter((t) => !desc.tables[t.table]?.trim()).map((t) => t.table), 'tables not described in descriptions.json').toEqual([]);
    expect(Object.keys(desc.columns).filter((k) => !real.has(k)), 'descriptions.json names columns that do not exist').toEqual([]);
    expect(Object.keys(cls.classes).filter((k) => !real.has(k)), 'export-classes.json names columns that do not exist').toEqual([]);
    expect(Object.values(cls.classes).filter((c) => !(EXPORT_CLASSES as readonly string[]).includes(c))).toEqual([]);
  });

  it('the comment in the database is the description in the file (so the two cannot drift)', async () => {
    const { rows } = await buildDictionary(ownerDb());
    const desc = loadDescriptions();
    const off = rows.filter((r) => { const d = desc.columns[`${r.table}.${r.column}`]; return d && !r.description.startsWith(d.d.trim().replace(/[.!?]$/, '')); }).map((r) => `${r.table}.${r.column}`);
    expect(off).toEqual([]);
  });
});

describe('what is never exported', () => {
  /**
   * The ONLY columns flagged mail text, model output, secret or security that may be written at all, and only as export_opt_in (never by default). Each has a reason; docs/records/DATA-DICTIONARY.md repeats the list.
   * A model-derived value is never class 'export', and no flagged column may be added here without a reason.
   */
  const ALLOWED_OPT_IN_TEXT: Record<string, string> = {
    'rfq_lane.origin_text': 'the place as the customer wrote it: useful for the place-alias dataset, the Owner opts in',
    'rfq_lane.dest_text': 'the place as the customer wrote it: useful for the place-alias dataset, the Owner opts in',
    'rfq_outcome.reason_note': 'a note a person typed when closing the RFQ (at most 500 characters)',
    'approval_request.decision_reason': 'the reason a manager typed (at most 500 characters)',
    'amendment_proposal.note': 'a note a person typed with a decision',
    'partner_quote.carrier': 'the carrier name as the partner wrote it (short)',
    'partner_quote.via_port': 'the transshipment place as the partner wrote it (short)',
    'quote_option.via_port': 'the transshipment place as the partner wrote it (short)',
    'company_port_alias.alias_norm': 'the spelling of a place a person confirmed (short, lower case)',
    'rate_line.carrier': 'the carrier named on an uploaded rate sheet: the partner\'s or the company\'s own words',
    'rate_line.via_port': 'the transshipment place as written on an uploaded rate sheet',
    'rate_line.label': 'the name of a charge as written on an uploaded rate sheet',
    'rate_surcharge.label': 'the name of a charge as written on an uploaded rate sheet',
    'destination_tariff.label': 'the name of a charge as the company typed it',
    'rate_line.scope': 'what a sheet line covers, as written on the uploaded sheet',
  };
  it('a column that holds mail text, model output, a secret or security data is class "never"; the listed few typed or short words may be export_opt_in and nothing else', async () => {
    const { rows } = await buildDictionary(ownerDb());
    const wrong = rows.filter((r) => (r.mailText || r.modelOutput || r.secretOrSecurity) && r.exportClass !== 'never' && !(ALLOWED_OPT_IN_TEXT[`${r.table}.${r.column}`] && r.exportClass === 'export_opt_in')).map((r) => `${r.table}.${r.column}: ${r.exportClass}`);
    expect(wrong).toEqual([]);
    expect(Object.keys(ALLOWED_OPT_IN_TEXT).filter((k) => loadExportClasses().classes[k] !== 'export_opt_in')).toEqual([]);
  });
  it('free text a person types (notes) is opt-in or never, never plain export; verbatim partner, customer and mail words are never', async () => {
    const cls = loadExportClasses().classes;
    for (const k of ['company_holiday.note', 'margin_rule.note', 'rate_sheet.note', 'destination_tariff.note', 'fx_rate.source_note']) expect(cls[k], k).toBe('export_opt_in');
    for (const k of ['partner_quote.coverage', 'quote_option.coverage', 'rfq.coverage_confirmed', 'rfq.chosen_ack', 'rfq.assigned_note', 'rfq.lost_reason_text', 'customer_quote.lost_reason_text', 'customer_quote.message_id', 'review_log.system_answer', 'review_log.person_answer', 'lane_review.evidence_key']) expect(cls[k], k).toBe('never');
  });
  it('a column whose name says password, secret, token or ciphertext is never exported', async () => {
    const { rows } = await buildDictionary(ownerDb());
    expect(rows.filter((r) => /(password|secret|ciphertext|token(?!s))/i.test(r.column) && r.exportClass !== 'never').map((r) => `${r.table}.${r.column}`)).toEqual([]);
  });
  it('the whole of these tables is never exported: sign-in, sessions, mailboxes, mail drafts, Aqeel, the audit log, mail records, sanctions lists, footers, alerts, learning keys', async () => {
    const { rows } = await buildDictionary(ownerDb());
    const never = (t: string) => t.startsWith('auth_') || t.startsWith('aqeel_') || t.startsWith('audit_') || t.startsWith('sanction_') || t.startsWith('user_') && t !== 'user_choice' ||
      ['account_lockout', 'signin_fail', 'rate_hit', 'oauth_state_use', 'mailbox', 'mailbox_registry', 'rfq_message', 'rfq_mail_link', 'rfq_mail_ref', 'partner_reply_file', 'inbound_ledger', 'triage_item', 'alert', 'learned_entry', 'learning_secret', 'entry_use', 'entry_review', 'common_dismissal', 'possible_dismissal', 'rfq_user_view', 'email_template', 'company_branding', 'company_domain', 'company_directory', 'schema_migration', 'rfq_counter', 'user_choice', 'ref_unlocode', 'ref_dataset', 'ref_fx_rate'].includes(t);
    const leaked = rows.filter((r) => never(r.table) && r.exportClass !== 'never').map((r) => `${r.table}.${r.column}`);
    expect(leaked).toEqual([]);
  });
  it('the dictionary has the audit\'s lists: partner reply body, subject and sender; the RFQ\'s goods, subject and notes; the quote\'s evidence and notes', async () => {
    const cls = loadExportClasses().classes;
    for (const k of ['partner_reply.body', 'partner_reply.subject', 'partner_reply.from_addr', 'rfq_message.body', 'aqeel_message.text', 'aqeel_polish.polished_body', 'rfq.thread_subject', 'rfq.goods', 'rfq.flags', 'rfq.assumptions', 'rfq.open_questions', 'rfq.image_read_fields',
      'partner_quote.evidence', 'partner_quote.notes', 'partner_quote.warnings', 'partner_quote.charges', 'rfq_signal.sentence', 'lane_review.evidence_text', 'rfq_confirmation.text_shown', 'review_log.evidence', 'timeline_event.data', 'customer.credit_note', 'app_user.signature', 'sanction_entry.name']) expect(cls[k], k).toBe('never');
  });
});

describe('the gate for free text', () => {
  /**
   * EVERY text, varchar, jsonb or text[] column of class 'export' must be a code or an enum (a CHECK that lists or matches its values, or a key to a ref_* list), or be on this list with a reason.
   * A new free-text column marked 'export' by mistake therefore fails here. Ids, numbers, booleans, dates and instants are exempt by type. Do not add real free text to this list: classify it export_opt_in or never.
   */
  const EXPORT_TEXT_ALLOWED: Record<string, string> = {
    'company.name': 'the company\'s own name',
    'llm_usage.blacked_out': 'round 4.1: placeholder class names (a closed set) to counts, cleaned on write (blackedOutJson): never text',
    'customer.name': 'OWNER DECISION: a customer is a business, named in the company\'s own records; contact names are opt-in',
    'customer.name_norm': 'the same business name, lower case',
    'freight_partner.name': 'OWNER DECISION: a partner is a business; contact names are opt-in',
    'freight_partner.name_norm': 'the same business name, lower case',
    'quote_option.partner_names': 'OWNER DECISION: the partners\' business names at the time of the comparison',
    'approval_request.cancelled_why': 'a code the product writes (withdrawn, managers switched off ...)',
    'company_setting.timezone': 'an IANA time zone name, checked when written',
    'company_setting.min_margin_pct': 'numbers (percent) by mode',
    'company_setting.learning_trusted_kinds': 'kinds of learned entry, from the product\'s own list',
    'customer_answer.source_model_task': 'the name of a model task, set by the database from read_by',
    'partner_quote.source_model_task': 'the name of a model task, set by the database from read_by',
    'partner_reply.source_model_task': 'the name of a model task, set by the database from read_by',
    'rfq_field_source.model_task': 'the name of a model task, never its answer',
    'destination_tariff.section': 'always the word destination',
    'llm_usage.task': 'the name of a model task',
    'llm_usage.model': 'the name of the model',
    'partner_quote.covers': 'three booleans (origin, freight, destination)',
    'quote_option.components': 'states, amounts and currencies of the origin, freight and destination parts',
    'rate_line.equipment_key': 'a container size or a truck code, normalised by the sheet reader (at most 40 characters)',
    'rate_surcharge.equipment_key': 'a container size or a truck code, normalised by the sheet reader (at most 40 characters)',
    'review_log.source_ref': 'a pointer to our own row (for example rfq:<id>)',
    'rfq_confirmation.source_ref': 'a pointer to our own row (for example rfq:<id>)',
    'rfq_confirmation.target_key': 'which item of a kind was confirmed (origin, destination, a quote id)',
    'rfq_confirmation.ended_reason': 'a code the product writes (edit, revision, undo ...)',
    'rfq.pieces': 'piece lines: counts, sizes in cm and weights in kg only',
    'rfq_lane.equipment': 'container or truck type and counts (the reader\'s normalised keys; short words such as a truck type)',
    'timeline_event.kind': 'a code the product writes (rfq.won, partner.replied ...)',
    'rate_sheet.name': 'the name the company gave its own sheet',
    'partner_quote.sheet_name': 'the name the company gave its own sheet',
    'booking_leg.cases': 'the product\'s own two case words (new_customer, new_partner), held by a constraint',
    'company_document.kind': 'one product word (partner_protection), held by a constraint',
    'company_document.mime': 'one file type (application/pdf), held by a constraint',
  };
  const ACTOR = /(^|_)by$|^actor$/;   // who did it: user:<uuid> or system:<name>
  it('every free-text column classed export is a code or an enum, an actor, a pointer, or listed here with a reason', async () => {
    const { rows } = await buildDictionary(ownerDb());
    const coded = new Set((await ownerDb().query(`
      SELECT c.relname || '.' || a.attname AS k FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
       WHERE (k.contype = 'f' AND k.confrelid::regclass::text LIKE 'ref\\_%') OR (k.contype = 'c' AND (pg_get_constraintdef(k.oid) LIKE '%ANY (ARRAY%' OR pg_get_constraintdef(k.oid) LIKE '% ~ %' OR pg_get_constraintdef(k.oid) LIKE '%= ANY%'))`)).rows.map((r) => r.k as string));
    const free = rows.filter((r) => r.exportClass === 'export' && /^(text|character varying|jsonb)(\[\])?$|^text\[\]$|^character varying/.test(r.type) && !r.table.startsWith('ref_')
      && !coded.has(`${r.table}.${r.column}`) && !ACTOR.test(r.column));
    const flagged = free.map((r) => `${r.table}.${r.column} (${r.type})`).filter((k) => !EXPORT_TEXT_ALLOWED[k.split(' ')[0]!]);
    expect(flagged, 'free-text columns classed export with no reason: classify them export_opt_in or never, or list them with a reason').toEqual([]);
    expect(Object.keys(EXPORT_TEXT_ALLOWED).filter((k) => loadExportClasses().classes[k] !== 'export')).toEqual([]);
  });
});
