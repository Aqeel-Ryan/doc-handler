// SEED FOR THE SPEED CHECK (round 5.4; test only): one company with a coordinator, 500 open RFQs (plus won and passed-on ones) with their work state, and 5,000 mails.
// Where the mail lives (decision 13: nothing about ordinary mail is stored): the 5,000 mails are in the FAKE mailbox of the e2e API (apps/api/src/modules/inbox/fake-inbox.ts), posted to
// POST /__e2e/inbox/bulk, and the inbox reads them live as it would read a provider. The database holds only what the product stores: the RFQs, their work state and mail refs (ids, no text).
//
//   E2E_DB=spot_e2e_p54 E2E_API_PORT=4330 pnpm exec tsx tools/scripts/test/seed-speed.ts          (db part, then the mail part when the API answers)
//   pnpm exec tsx tools/scripts/test/seed-speed.ts --db      only the database part     --mail  only the mail part (the fake mailbox is in the API's memory: it is empty after every API start)
// The company and Sara (sara@e2e.test / e2e-coordinator-password-1) are the e2e seed's when it ran (e2e/run.ts); otherwise they are made here.
// REFUSES any database whose name does not start with spot_e2e or spot_speed, and any production environment.
const dbName = process.env.E2E_DB ?? 'spot_e2e';
const pgPort = process.env.PG_PORT ?? '5442';
if (!/^spot_(e2e|speed)/.test(dbName)) throw new Error(`seed-speed refuses the database "${dbName}": only a throwaway database (spot_e2e* or spot_speed*)`);
if ((process.env.NODE_ENV ?? '') === 'production') throw new Error('seed-speed never runs in production');
const url = (user: string) => `postgres://${user}:${user}@127.0.0.1:${pgPort}/${dbName}`;
process.env.DATABASE_URL = url('spot_app');
const apiPort = Number(process.env.E2E_API_PORT ?? 4110);
const args = new Set(process.argv.slice(2));
const doDb = args.has('--db') || !args.has('--mail');
const doMail = args.has('--mail') || !args.has('--db');

export const RFQ_OPEN = 500, RFQ_WON = 50, RFQ_PASSED = 25, MAILS = 5000;
const UID0 = 10_000;
const imapId = (uid: number): string => `${Buffer.from('INBOX', 'utf8').toString('base64url')}.1.${uid}`;   // as fake-inbox.ts imapId
const STEPS = ['check', 'drafts', 'waiting', 'compare', 'price', 'send', 'sent', 'answered'] as const;   // the kinds of an open RFQ, in the order of the work

interface SeedRfq { n: number; kind: (typeof STEPS)[number] | 'won' | 'passed'; uids: Array<{ uid: number; role: 'customer' | 'partner' | 'sent'; attach: boolean }> }
const plan: SeedRfq[] = [];
{
  let uid = UID0;
  const mk = (n: number, kind: SeedRfq['kind']) => {
    const uids: SeedRfq['uids'] = [{ uid: uid++, role: 'customer', attach: n % 4 === 0 }];
    if (!['check', 'drafts'].includes(kind)) uids.push({ uid: uid++, role: 'sent', attach: false });
    if (!['check', 'drafts', 'waiting'].includes(kind)) uids.push({ uid: uid++, role: 'partner', attach: n % 3 === 0 });
    plan.push({ n, kind, uids });
  };
  for (let i = 0; i < RFQ_OPEN; i++) mk(i, STEPS[i % STEPS.length]!);
  for (let i = 0; i < RFQ_WON; i++) mk(RFQ_OPEN + i, 'won');
  for (let i = 0; i < RFQ_PASSED; i++) mk(RFQ_OPEN + RFQ_WON + i, 'passed');
}

async function seedDb() {
  const { createPool, withTenant } = await import('@spot/db');
  const db = createPool();
  const owner = createPool(url('spot_owner'));   // the owner role looks the company up (the app role sees nothing before a company is named)
  let tenant = (await owner.query(`SELECT tenant_id FROM auth_credential WHERE email = 'sara@e2e.test'`)).rows[0]?.tenant_id as string | undefined;
  await owner.end();
  if (!tenant) {
    const { acceptInvite, createCompany, createInvite } = await import('@spot/access');
    const c = await createCompany(db, { name: 'Speed Freight', country: 'QA', adminEmail: 'admin@e2e.test' }, 'system:seed-speed');
    await acceptInvite(db, c.inviteToken, 'Ada Admin', 'e2e-admin-password-1');
    const inv = await withTenant(db, c.tenantId, (tx) => createInvite(tx, 'sara@e2e.test', 'coordinator', 'system:seed-speed', new Date(), { alsoCoordinator: false }));
    await acceptInvite(db, inv.token, 'Sara Coordinator', 'e2e-coordinator-password-1');
    await withTenant(db, c.tenantId, async (tx) => { const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string; await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@e2e.test', 'manage')`, [sara]); });
    tenant = c.tenantId;
    console.log('seed-speed: made the company Speed Freight and sara@e2e.test');
  }
  const t0 = Date.now();
  await withTenant(db, tenant, async (tx) => {
    const sara = (await tx.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
    const omar = (await tx.query(`SELECT id FROM app_user WHERE email = 'omar@e2e.test'`)).rows[0]?.id as string | undefined;
    const box = (await tx.query(`SELECT id FROM mailbox WHERE address = 'sara@e2e.test'`)).rows[0].id as string;
    if ((await tx.query(`SELECT 1 FROM rfq WHERE reference LIKE 'RFQ-2026-9%' LIMIT 1`)).rows[0]) throw new Error('seed-speed already ran on this database (drop it and start again)');
    // 60 customers with a contact each; 8 partners
    const customers: string[] = [];
    for (let i = 0; i < 60; i++) {
      const name = `Speed Customer ${String(i).padStart(2, '0')}`;
      const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), $1, $2, true) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Buyer', $2)`, [id, `buyer@speed-customer-${i}.test`]);
      customers.push(id);
    }
    const partners: string[] = [];
    for (let i = 0; i < 8; i++) {
      const name = `Speed Partner ${i}`;
      partners.push((await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:seed-speed') RETURNING id`, [name, name.toLowerCase(), `rates@speed-partner-${i}.test`])).rows[0].id as string);
    }
    for (const p of plan) {
      const open = !['won', 'passed'].includes(p.kind);
      // who holds it: most are Sara's; a tenth nobody's; a tenth Omar's (not visible to Sara)
      const holder = p.n % 10 === 3 ? null : p.n % 10 === 7 && omar ? omar : sara;
      const cust = customers[p.n % customers.length]!;
      const email = `buyer@speed-customer-${p.n % customers.length}.test`;
      const subject = `Quotation request ${1 + (p.n % 4)}x40HC Shanghai to Hamad (speed ${p.n})`;
      const rfq = (await tx.query(
        `INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, customer_id, customer_email, customer_email_confirmed_at, goods, incoterm, ready_date, thread_subject, source, assigned_how, assigned_at, created_at, updated_at)
         VALUES (app_current_tenant(), $1, $2, $2, $3, $4, now(), 'ceramic tiles', 'FOB', current_date + 7, $5, 'inside_mail', 'own_mailbox', now(), now() - ($6 || ' minutes')::interval, now() - ($6 || ' minutes')::interval) RETURNING id`,
        [`RFQ-2026-${90000 + p.n}`, holder, cust, email, subject, String(p.n * 7)])).rows[0].id as string;
      await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment, added_by) VALUES (app_current_tenant(), $1, 1, 'FCL', NULL, 'Shanghai', NULL, 'Hamad', '{"containerType":"40HC","count":1}', 'system:seed-speed')`, [rfq]);
      for (const [i, m] of p.uids.entries()) {
        await tx.query(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, now() - ($6 || ' minutes')::interval)`,
          [rfq, box, `1:${m.uid}`, m.role, m.role === 'sent' ? 'out' : 'in', String(p.n * 7 + (p.uids.length - i) * 30)]);
      }
      const partner = partners[p.n % partners.length]!;
      const request = (status: 'draft' | 'sent') => tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, sent_at, created_by) VALUES (app_current_tenant(), $1, 'partner_request', $2, 'partner', '{p@partner.test}', 's', 'b', $3, CASE WHEN $4 THEN now() - interval '1 hour' END, 'system:seed-speed')`, [rfq, status, partner, status !== 'draft']);
      const price = async (chosen: boolean) => {
        const pq = (await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source, status) VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct', '{"from":"port","to":"port","covers_to":null,"text":null}', '[]', 'hand', $3) RETURNING id`, [rfq, partner, chosen ? 'selected' : 'received'])).rows[0].id as string;
        if (!chosen) return null;
        const o = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, suggested, rank, valid_until, transit_days, routing, incoterm) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[$2::uuid], ARRAY['Speed Partner'], 'USD', 1000, true, true, true, 1, '2099-01-01', 20, 'direct', 'FOB') RETURNING id`, [rfq, pq])).rows[0].id as string;
        await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfq, o]);
        return o;
      };
      const quotation = async (o: string, status: string) => tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, created_by, sent_at) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 1000, 12, 1120, $3, '2099-01-01', 'en', $4, $3, CASE WHEN $4 = 'draft' THEN NULL ELSE now() - interval '1 day' END)`, [rfq, o, holder ?? sara, status]);
      switch (p.kind) {
        case 'drafts': await request('draft'); break;
        case 'waiting': await request('sent'); await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq]); break;
        case 'compare': await request('sent'); await price(false); await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq]); break;
        case 'price': await request('sent'); await price(true); break;
        case 'send': await request('sent'); await quotation((await price(true))!, 'draft'); break;
        case 'sent': case 'answered': {
          await request('sent'); await quotation((await price(true))!, 'sent'); await tx.query(`UPDATE rfq SET stage = 'awaiting' WHERE id = $1`, [rfq]);
          if (p.kind === 'answered') await tx.query(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by) VALUES (app_current_tenant(), $1, 'question', 'rules')`, [rfq]);
          break;
        }
        case 'won': case 'passed': {
          await request('sent'); await quotation((await price(true))!, 'accepted');
          await tx.query(`UPDATE rfq SET status = 'won', won_at = now() - interval '3 days', stage = 'awaiting', passed_on_at = CASE WHEN $2 THEN now() - interval '1 day' END WHERE id = $1`, [rfq, p.kind === 'passed']);
          break;
        }
        default: break;
      }
      if (!open && p.kind === 'passed' && holder !== sara) await tx.query(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [rfq, sara]);
    }
  });
  await db.end();
  console.log(`seed-speed: ${plan.length} RFQs (${RFQ_OPEN} open, ${RFQ_WON} won, ${RFQ_PASSED} passed on) with their mail refs in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
async function seedMail() {
  const base = `http://127.0.0.1:${apiPort}/__e2e/inbox`;
  const t0 = Date.now();
  const mails: Array<Record<string, unknown>> = [];
  const T = Date.parse('2026-12-04T12:00:00Z');
  const at = (minutesAgo: number) => new Date(T - minutesAgo * 60_000).toISOString();
  for (const p of plan) {
    for (const [i, m] of p.uids.entries()) {
      const mins = p.n * 7 + (p.uids.length - i) * 30;
      mails.push({
        id: imapId(m.uid), threadId: `t-speed-rfq-${p.n}`, folder: m.role === 'sent' ? 'sent' : p.n % 11 === 0 ? 'archive' : 'inbox', read: m.role === 'sent' || p.n % 3 !== 0, flagged: p.n % 29 === 0, at: at(mins),
        subject: `${m.role === 'customer' ? '' : 'Re: '}Quotation request ${1 + (p.n % 4)}x40HC Shanghai to Hamad (speed ${p.n})`,
        from: m.role === 'sent' ? 'sara@e2e.test' : m.role === 'partner' ? `rates@speed-partner-${p.n % 8}.test` : `buyer@speed-customer-${p.n % 60}.test`, fromName: m.role === 'sent' ? 'Sara Coordinator' : m.role === 'partner' ? 'Speed Rates' : `Buyer ${p.n % 60}`,
        text: `Hello,\n\nPlease quote 1 x 40HC from Shanghai to Hamad, ceramic tiles, FOB (speed ${p.n}).\n\n${'This line stands for the body of a real freight mail. '.repeat(8)}\n\nRegards`,
        ...(m.attach ? { attach: 'pdf' } : {}),
      });
    }
  }
  const folders = ['inbox', 'inbox', 'inbox', 'inbox', 'archive', 'archive', 'sent', 'junk', 'deleted'];
  for (let i = 0; mails.length < MAILS; i++) {
    const f = folders[i % folders.length]!;
    mails.push({
      id: `sp-${i}`, threadId: `t-sp-${i % 1400}`, folder: f, read: i % 5 !== 0, flagged: i % 37 === 0, at: at(20 + i * 17), subject: `${['Weekly rates bulletin', 'Schedule update', 'Invoice reminder', 'Customs notice', 'Booking confirmation', 'Meeting notes'][i % 6]} ${i}`,
      from: f === 'sent' ? 'sara@e2e.test' : `sender${i % 300}@news-${i % 40}.test`, fromName: `Sender ${i % 300}`, text: `A mail of the speed set, number ${i}. ${'Plain words for the preview and the body. '.repeat(10)}`, ...(i % 9 === 0 ? { attach: 'pdf' } : {}),
    });
  }
  for (let i = 0; i < mails.length; i += 100) {
    const r = await fetch(`${base}/bulk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: 'sara@e2e.test', mails: mails.slice(i, i + 100), pdf: PDF }) });
    if (!r.ok) throw new Error(`bulk ${i}: ${r.status} ${await r.text()}`);
  }
  console.log(`seed-speed: ${mails.length} mails in the fake mailbox of sara@e2e.test in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

if (doDb) await seedDb();
if (doMail) await seedMail();
