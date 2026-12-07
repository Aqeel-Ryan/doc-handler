import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant } from '@spot/db';
import { audit } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { guardedStore } from '../../common/storage.ts';
import { sha256Hex } from '../send/bytes.ts';
import { storeFor } from '../send/doors.ts';

/**
 * THE COMPANY'S PARTNER PROTECTION DOCUMENT (decision 16: "the Owner uploads the document once for the whole company", replaced when needed). Owner only (`protection.document`): the coordinators, the manager and
 * the Admin get 403. A PDF of at most 10 MB, checked from its bytes, scanned (fail closed) and kept in the private file store; a replacement is a NEW VERSION and the old one is stamped, never deleted. A draft made
 * with an older version cannot be sent until the person refreshes it (the Send route: 409 document_replaced). Spot reads none of the document: it is the Owner's own legal text, and it is attached as it is.
 *   GET  /settings/protection-document   the current version and the history (names, versions, who and when)
 *   POST /settings/protection-document   { name, data } the PDF as base64: upload the first one or replace the current one
 */
const MAX_BYTES = 10 * 1024 * 1024;
const body = z.object({ name: z.string().trim().min(1).max(200), data: z.string().min(1).max(14_500_000) }).strict();

@Controller('settings/protection-document')
export class ProtectionDocumentController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private may(req: AuthedRequest): void { if (!can(req.session, 'protection.document')) throw forbidden('Only the Owner holds the partner protection document.'); }

  @Get()
  async current(@Req() req: AuthedRequest) {
    this.may(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT d.id, d.version, d.filename, d.bytes, d.uploaded_at, d.replaced_at, u.display_name AS uploaded_by FROM company_document d LEFT JOIN app_user u ON u.tenant_id = d.tenant_id AND u.id = d.uploaded_by
          WHERE d.kind = 'partner_protection' ORDER BY d.version DESC`)).rows;
      const on = !!(await tx.query(`SELECT partner_protection_enabled AS enabled FROM company_setting`)).rows[0]?.enabled;
      const shape = (r: Record<string, any>) => ({ id: r.id, version: r.version, filename: r.filename, bytes: r.bytes, uploadedAt: r.uploaded_at, uploadedBy: r.uploaded_by ?? null, replacedAt: r.replaced_at });
      return { current: rows.find((r) => !r.replaced_at) ? shape(rows.find((r) => !r.replaced_at)!) : null, history: rows.filter((r) => r.replaced_at).map(shape), switchOn: on };
    });
  }

  @Post() @HttpCode(200)
  async upload(@Req() req: AuthedRequest, @Body() b0: unknown) {
    this.may(req);
    const b = parse(body, b0, 'Choose a PDF file.');
    const bytes = new Uint8Array(Buffer.from(b.data, 'base64'));
    if (!bytes.length) throw new Coded(422, 'empty', 'That file is empty.');
    if (bytes.length > MAX_BYTES) throw new Coded(413, 'too_big', 'The document is larger than 10 MB. Choose a smaller PDF.');
    if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new Coded(422, 'not_pdf', 'The partner protection document must be a PDF file.');
    const scan = await (this.deps.scanner ?? this.deps.files?.scanner)?.scan(bytes).catch(() => null);
    if (!scan) throw new Coded(503, 'scan_unavailable', 'The file could not be checked for malware, so it was not kept. Try again in a few minutes.');
    if (!scan.clean) throw new Coded(422, 'refused_malware', 'The malware scan refused this file.');
    const raw = storeFor(this.deps);
    if (!raw) throw new Coded(503, 'storage_down', 'File storage is not set up. Nothing was kept.');
    const store = guardedStore(raw);
    const name = b.name.replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 200) || 'Partner-protection-document.pdf';
    const userId = req.session.id;
    // Two things can go wrong around the insert (review item 9): the row is not written (the object just stored would be an orphan: it is deleted again), and two first uploads at the same moment both see "no current
    // version" and the second hits the unique index (it starts over, sees the first and becomes the next version).
    for (let attempt = 0; ; attempt++) {
      const id = randomUUID();
      let key = '';
      try {
        return await withTenant(this.deps.db, req.tenantId, async (tx) => {
          const prev = (await tx.query(`SELECT id, version FROM company_document WHERE kind = 'partner_protection' AND replaced_at IS NULL FOR UPDATE`)).rows[0];
          const version = prev ? Number(prev.version) + 1 : Number((await tx.query(`SELECT coalesce(max(version), 0) + 1 AS v FROM company_document WHERE kind = 'partner_protection'`)).rows[0].v);
          const tenant = (await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t as string;
          key = `company-documents/${tenant}/partner-protection/${id}.pdf`;
          await store.put(key, bytes, 'application/pdf');
          const sha = sha256Hex(bytes);
          if (prev) await tx.query(`UPDATE company_document SET replaced_at = now(), replaced_by = $2 WHERE id = $1`, [prev.id, userId]);
          await tx.query(
            `INSERT INTO company_document (id, tenant_id, kind, version, filename, mime, bytes, sha256, object_key, uploaded_by) VALUES ($1, app_current_tenant(), 'partner_protection', $2, $3, 'application/pdf', $4, $5, $6, $7)`,
            [id, version, name, bytes.length, sha, key, userId]);
          await audit(tx, { actor: req.actor, action: prev ? 'company_document.replaced' : 'company_document.uploaded', entity: 'company_document', entityId: id, data: { kind: 'partner_protection', version, bytes: bytes.length, sha256: sha, replaces: prev?.id ?? null } });
          return { id, version, filename: name, bytes: bytes.length, replaced: !!prev };
        });
      } catch (e) {
        if (key) await store.purge(key).catch(() => undefined);   // nothing was kept: the stored object goes too
        if ((e as { code?: string }).code === '23505' && attempt < 2) continue;
        throw e;
      }
    }
  }
}
