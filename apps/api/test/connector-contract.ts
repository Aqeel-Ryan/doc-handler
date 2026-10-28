import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import type { MailConnector } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';

/**
 * THE contract every mailbox connector passes (Google and IMAP today; Outlook adopts it by adding a
 * harness). It checks the rules the brief sets for all of them, through the shared interface only:
 * nothing stored before Start, dry run stores nothing, window from Start, links and attachments through
 * the normal upload path (source=email), the owner joins the shipment, no body stored, idempotent,
 * pause, back-off, no secret leaves the server, no write to the mailbox, disconnect deletes the secret.
 */

export interface ContractHarness {
  name: string;
  db: Db;
  deps: Deps;
  connector: MailConnector<never>;
  /** A connected mailbox (not started yet) for a new person in a new company, with one shipment. */
  setup(): Promise<{ tenantId: string; userId: string; userEmail: string; mailboxId: string; reference: string; shipmentId: string }>;
  /** Puts a mail in the mailbox (as if it had arrived at `at`). */
  addMail(raw: string, at?: Date): Promise<void>;
  /** Write operations that reached the mailbox (should stay 0) and flag changes on the server. */
  mailboxWrites(): number;
  /** The next read fails like a server problem (and the one after works again). */
  failNextRead(): Promise<void>;
  recover(): Promise<void>;
}

const pdfBytes = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf'));

export function connectorContract(make: () => Promise<ContractHarness>) {
  let h: ContractHarness;
  let s: Awaited<ReturnType<ContractHarness['setup']>>;
  const marker = `contract-body-${randomBytes(6).toString('hex')}`;
  const idTag = randomBytes(6).toString('hex');
  const mail = (id: string, subject: string, attachments = 0) => {
    const parts = [`--C\r\nContent-Type: text/plain\r\n\r\n${marker}\r\n`];
    for (let i = 0; i < attachments; i++) {
      const b64 = Buffer.concat([pdfBytes, Buffer.from(`\n%${randomBytes(8).toString('hex')}\n`)]).toString('base64');
      parts.push(`--C\r\nContent-Type: application/pdf; name="c${i}.pdf"\r\nContent-Disposition: attachment; filename="c${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64}\r\n`);
    }
    return [`Message-ID: <${id}-${idTag}@ext.example.test>`, 'Date: Tue, 20 Oct 2026 09:15:00 +0300', 'From: agent@ext.example.test', `To: ${s.userEmail}`, `Subject: ${subject}`,
      'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="C"', '', parts.join('') + '--C--'].join('\r\n');
  };
  const counts = () => withTenant(h.db, s.tenantId, async (tx) => {
    const n = async (t: string) => (await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
    return { mail: await n('mail_message'), links: await n('mail_link'), unmatched: await n('mail_unmatched'), documents: await n('document'), audit: await n(`audit_entry WHERE action LIKE 'mail.%'`) };
  });
  let clock = Date.now();
  const tick = (minutes = 1) => new Date((clock += minutes * 60_000));

  beforeAll(async () => {
    h = await make();
    s = await h.setup();
  });

  describe('mailbox connector contract', () => {
    it('status() returns no secret', async () => {
      const st = await h.connector.status(s.tenantId, s.mailboxId);
      expect(st).toMatchObject({ id: s.mailboxId, status: 'connected', sync_state: 'preview' });
      expect(Object.keys(st!).filter((k) => /cipher|token|password|secret/i.test(k))).toEqual([]);
    });

    it('dry run reports what would link and stores nothing', async () => {
      await h.addMail(mail('pre-1', `Docs for ${s.reference}`, 1), new Date(Date.now() - 3 * 86_400_000));
      await h.addMail(mail('pre-2', 'Nothing to do with us'), new Date(Date.now() - 2 * 86_400_000));
      const before = await counts();
      const p = await h.connector.preview(s.tenantId, s.mailboxId, 14);
      expect(p).toMatchObject({ examined: 2, matched: 1, days: 14, shipments: [{ id: s.shipmentId, reference: s.reference, mails: 1 }] });
      expect(await counts()).toEqual(before);
    });

    it('reads nothing before Start', async () => {
      expect((await h.connector.sync(s.tenantId, s.mailboxId, tick())).stoppedBy).toBe('not_active');
    });

    it('after Start (from now): older mail is never read; new mail links, its attachment goes through the upload path as source=email, the owner joins', async () => {
      expect(await h.connector.start(s.tenantId, s.mailboxId, 0, `user:${s.userId}`)).toBe(true);
      await new Promise((r) => setTimeout(r, 1100)); // a mail strictly after Start, at the providers' one-second date precision
      await h.addMail(mail('new-1', `Packing list ${s.reference}`, 1));
      const r = await h.connector.sync(s.tenantId, s.mailboxId, tick());
      expect(r).toMatchObject({ processed: 1, linked: 1, attachmentsAdded: 1, stoppedBy: null });
      await withTenant(h.db, s.tenantId, async (tx) => {
        const subjects = (await tx.query(`SELECT m.subject FROM mail_link l JOIN mail_message m ON m.id = l.mail_id WHERE l.shipment_id = $1`, [s.shipmentId])).rows.map((x) => x.subject);
        expect(subjects).toEqual([`Packing list ${s.reference}`]);
        const src = (await tx.query(`SELECT e.source FROM document d JOIN document_version v ON v.document_id = d.id JOIN ingest_envelope e ON e.id = v.envelope_id WHERE d.shipment_id = $1`, [s.shipmentId])).rows;
        expect(src.map((x) => x.source)).toEqual(['email']);
        const owner = (await tx.query(`SELECT source FROM shipment_participant WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NULL`, [s.shipmentId, s.userId])).rows;
        expect(owner).toHaveLength(1);
      });
    });

    it('reading again adds nothing', async () => {
      const before = await counts();
      expect((await h.connector.sync(s.tenantId, s.mailboxId, tick())).processed).toBe(0);
      expect(await counts()).toEqual(before);
    });

    it('never stores a mail body', async () => {
      const all = await withTenant(h.db, s.tenantId, async (tx) => JSON.stringify([(await tx.query(`SELECT * FROM mail_message`)).rows, (await tx.query(`SELECT * FROM audit_entry`)).rows]));
      expect(all).not.toContain(marker);
    });

    it('pause stops reading; resume continues', async () => {
      await h.connector.pause(s.tenantId, s.mailboxId, true, `user:${s.userId}`);
      await h.addMail(mail('new-2', `Invoice ${s.reference}`, 1));
      expect((await h.connector.sync(s.tenantId, s.mailboxId, tick())).stoppedBy).toBe('paused');
      await h.connector.pause(s.tenantId, s.mailboxId, false, `user:${s.userId}`);
      expect(await h.connector.sync(s.tenantId, s.mailboxId, tick())).toMatchObject({ processed: 1, stoppedBy: null });
    });

    it('a server problem backs off, then reading continues', async () => {
      await h.failNextRead();
      const at = tick();
      expect((await h.connector.sync(s.tenantId, s.mailboxId, at)).stoppedBy).toBe('error');
      expect((await h.connector.sync(s.tenantId, s.mailboxId, at)).stoppedBy).toBe('backoff');
      await h.recover();
      expect((await h.connector.sync(s.tenantId, s.mailboxId, tick(2))).stoppedBy).toBeNull();
    });

    it('the Unmatched list is live and hash-only; linking one by hand files it', async () => {
      await h.addMail(mail('lonely', 'See attached', 1));
      await h.connector.sync(s.tenantId, s.mailboxId, tick());
      const stored = await withTenant(h.db, s.tenantId, async (tx) => (await tx.query(`SELECT * FROM mail_unmatched`)).rows);
      expect(stored.length).toBeGreaterThan(0);
      expect(Object.keys(stored[0])).toEqual(['tenant_id', 'mailbox_id', 'message_id_hash', 'seen_at']);
      const item = (await h.connector.unmatched(s.tenantId, s.mailboxId)).find((m) => m.subject === 'See attached')!;
      expect(item).toBeTruthy();
      const r = await h.connector.linkUnmatched(s.tenantId, s.mailboxId, item.provider_id, s.shipmentId, `user:${s.userId}`);
      expect(r.attachments.map((a) => a.outcome)).toEqual(['added']);
    });

    it('nothing was ever written to the mailbox', () => {
      expect(h.mailboxWrites()).toBe(0);
    });

    it('disconnect deletes the stored secret', async () => {
      expect(await h.connector.disconnect(s.tenantId, s.mailboxId, `user:${s.userId}`)).toBe(true);
      const row = await withTenant(h.db, s.tenantId, async (tx) => (await tx.query(`SELECT status, token_ciphertext, password_ciphertext, send_allowed FROM mailbox WHERE id = $1`, [s.mailboxId])).rows[0]);
      expect(row).toEqual({ status: 'disconnected', token_ciphertext: null, password_ciphertext: null, send_allowed: false });
    });
  });
}
