import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { audit, loadInsideCheck } from '@spot/kernel';

/**
 * THE LCL DIGEST (decision 50, switch by decision 51). A per-user ask-once switch ('lcl_digest' in user_choice), OFF until the person answers. For a person who answered "on" AND typed an address inside the company, the
 * worker pass 'lcl-digest' writes, once for each finished week (Monday to Sunday, in the company's time zone), ONE row in lcl_digest: the text listing THAT PERSON'S OWN LCL RFQs that were quoted or won in the week,
 * by lane, with volume, weight, ready date and stage. NO PRICE, no customer name, no cost, no markup. Then ONE alert tells the person it is ready.
 *
 * It SENDS NOTHING and cannot: it touches no mailbox and no mail door (apps/api/test/no-auto-send.unit.test.ts lists the job and proves the worker reaches no send or compose code). The text waits in the database;
 * the person presses "Open as a draft in my mailbox", which uses the existing compose draft route of their OWN mailbox, reads it, and sends it themselves (decision 42).
 * Only the person's own RFQs (assignee) go in; another person's switch, answer or RFQs are never read for them. A week with nothing to list makes no digest and no alert.
 */
export const DIGEST_ACTOR = 'system:lcl-digest';
export const DIGEST_CHOICE = 'lcl_digest';

const addDays = (iso: string, n: number): string => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const localDay = (d: Date, zone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
/** Monday of the week that contains the local day `iso`. */
const mondayOf = (iso: string): string => { const dow = new Date(`${iso}T00:00:00Z`).getUTCDay(); return addDays(iso, dow === 0 ? -6 : 1 - dow); };
/** The week that ended most recently: its Monday and its Sunday (company local dates). On any day of a week, the week before it. */
export function lastFinishedWeek(now: Date, zone: string): { start: string; end: string } {
  const start = addDays(mondayOf(localDay(now, zone)), -7);
  return { start, end: addDays(start, 6) };
}

export interface DigestLine { reference: string; what: 'quoted' | 'won'; lane: string; cbm: number | null; kg: number | null; ready: string | null; stage: string }
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });

/** Pure: the digest's words from its lines (grouped by lane). No price field exists in a line, so none can be printed. */
export function digestText(week: { start: string; end: string }, lines: DigestLine[]): { subject: string; body: string } {
  const byLane = new Map<string, DigestLine[]>();
  for (const l of lines) (byLane.get(l.lane) ?? byLane.set(l.lane, []).get(l.lane)!).push(l);
  const out: string[] = [`LCL RFQs, ${week.start} to ${week.end}`, ''];
  for (const [lane, ls] of [...byLane].sort((a, b) => a[0].localeCompare(b[0]))) {
    out.push(lane);
    for (const l of ls.sort((a, b) => a.reference.localeCompare(b.reference))) {
      out.push(`- ${l.reference}: ${l.what}; ${l.cbm != null ? `${fmt(l.cbm)} cbm` : 'volume not stated'}; ${l.kg != null ? `${fmt(l.kg)} kg` : 'weight not stated'}; ready ${l.ready ?? 'not stated'}; stage ${l.stage}`);
    }
    out.push('');
  }
  out.push(`${lines.length} RFQ${lines.length === 1 ? '' : 's'}.`);
  return { subject: `LCL RFQs, week of ${week.start}`, body: out.join('\n') };
}

/** The person's OWN LCL RFQs quoted (a quotation sent) or won in the week. Reads only. */
export async function digestLines(tx: Tx, userId: string, week: { start: string; end: string }, zone: string): Promise<DigestLine[]> {
  const rows = (await tx.query(
    `SELECT r.reference, r.stage, r.status, r.volume_cbm, r.weight_kg, to_char(r.ready_date, 'YYYY-MM-DD') AS ready,
            (r.status = 'won' AND r.won_at IS NOT NULL AND (r.won_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date) AS won_in_week,
            EXISTS (SELECT 1 FROM customer_quote q WHERE q.rfq_id = r.id AND q.tenant_id = r.tenant_id AND q.sent_at IS NOT NULL AND (q.sent_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date) AS quoted_in_week,
            l.origin, l.dest, l.equipment
       FROM rfq r
       JOIN LATERAL (SELECT coalesce(o.name, x.origin_locode, 'unresolved place') AS origin, coalesce(d.name, x.dest_locode, 'unresolved place') AS dest, x.equipment
                       FROM rfq_lane x LEFT JOIN ref_unlocode o ON o.code = x.origin_locode LEFT JOIN ref_unlocode d ON d.code = x.dest_locode
                      WHERE x.rfq_id = r.id AND x.mode = 'LCL' ORDER BY x.seq LIMIT 1) l ON true
      WHERE r.assignee_id = $1`, [userId, week.start, week.end, zone])).rows;
  const out: DigestLine[] = [];
  for (const r of rows) {
    if (!r.won_in_week && !r.quoted_in_week) continue;
    const e = (r.equipment ?? {}) as Record<string, unknown>;
    const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Number(v));
    out.push({ reference: r.reference, what: r.won_in_week ? 'won' : 'quoted', lane: `${r.origin} to ${r.dest}`, cbm: n(e.cbm) ?? n(r.volume_cbm), kg: n(e.kg) ?? n(r.weight_kg), ready: r.ready ?? null, stage: r.stage });
  }
  return out;
}

/**
 * One company's pass. For each active person whose saved answer is 'on' (since before the end of the week) and who has an address: the digest of the last finished week, once. Returns the digests made.
 * Idempotent: a week already made (lcl_digest unique on the person and the week) is left alone, so running the pass again changes nothing.
 */
export async function lclDigestTenant(tx: Tx, now: Date): Promise<number> {
  const zone = ((await tx.query(`SELECT timezone FROM company_setting`)).rows[0]?.timezone as string | undefined) ?? 'UTC';
  const week = lastFinishedWeek(now, zone);
  const people = (await tx.query(
    `SELECT u.id, s.to_addr FROM user_choice c JOIN app_user u ON u.id = c.user_id AND u.tenant_id = c.tenant_id JOIN lcl_digest_setting s ON s.user_id = u.id AND s.tenant_id = u.tenant_id
      WHERE c.key = $1 AND c.value = 'on' AND u.status = 'active' AND (c.answered_at AT TIME ZONE $3)::date <= $2::date
        AND NOT EXISTS (SELECT 1 FROM lcl_digest d WHERE d.user_id = u.id AND d.tenant_id = u.tenant_id AND d.week_start = $4::date)
      ORDER BY u.id`, [DIGEST_CHOICE, week.end, zone, week.start])).rows as Array<{ id: string; to_addr: string }>;
  let made = 0;
  const inside = await loadInsideCheck(tx);
  for (const p of people) {
    if (!inside(p.to_addr)) continue;   // the address was inside when it was typed; a person who left or a domain taken off the list makes it stale: nothing is made for it until it is set again
    const lines = await digestLines(tx, p.id, week, zone);
    if (!lines.length) continue;
    const t = digestText(week, lines);
    const row = (await tx.query(
      `INSERT INTO lcl_digest (tenant_id, user_id, week_start, to_addr, subject, body, rfq_count) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) ON CONFLICT (tenant_id, user_id, week_start) DO NOTHING RETURNING id`,
      [p.id, week.start, p.to_addr, t.subject, t.body, lines.length])).rows[0];
    if (!row) continue;
    await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'lcl_digest_ready', NULL, $2)`, [p.id, `Your weekly LCL list for ${week.start} is ready. Open it as a draft in your mailbox.`]);
    await audit(tx, { actor: DIGEST_ACTOR, action: 'lcl_digest.made', entity: 'lcl_digest', entityId: row.id, data: { week: week.start, rfqs: lines.length } });
    made++;
  }
  return made;
}

/** The worker pass over every company. A failure in one company is logged and does not stop the others. Writes a row and an alert; sends nothing. */
export async function lclDigestAll(db: Db, now: Date = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) {
    try { n += await withTenant(db, t, (tx) => lclDigestTenant(tx, now)); }
    catch (e) { console.error(`[worker] LCL digest pass for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}
