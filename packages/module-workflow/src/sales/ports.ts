import type { Tx } from '@marsa/db';
import { COUNTRY_CODES } from './text.ts';

/**
 * What the Sales automation needs from outside, as small interfaces: a reader that turns free text into JSON (a
 * language model, or nothing: every reader has a deterministic fallback), and the mail it is given.
 */
export interface JsonReader {
  readonly id: string;
  /** Free text -> an object matching `schema`, or null when the model declined or answered badly. Never throws for a bad answer. */
  readJson(task: { name: string; instructions: string; schema: Record<string, unknown>; text: string }): Promise<unknown | null>;
  /** Calls that FAILED (an API error). A failure is not the model's opinion; see inbox.ts. */
  failures?: number;
}

/** The parts of an inbound mail the automation reads. The body is read in memory and never stored. */
export interface MailText {
  messageId: string | null;
  from: string | null;
  fromName?: string | null;
  to: string[];
  /** Copied recipients. A mail that only copies our mailbox (not addressed to it) is not an enquiry to us. */
  cc?: string[];
  subject: string;
  body: string;
  date: Date | null;
  inReplyTo: string[];
  references: string[];
  /** The text of the attachments (PDF, CSV, a photo), read only when a reader needs it. */
  attachmentsText?: () => Promise<string>;
  /** The file names of the attachments (cheap: no reading), to tell a document submission from a question. */
  attachmentNames?: string[];
  /** The attached files themselves (not inline images), for the one case they are kept: a partner's reply to a rate request. */
  attachmentFiles?: () => Array<{ filename: string; mimeType: string; bytes: Uint8Array }>;
  /** The sender's address failed SPF / DKIM / DMARC, or a Reply-To points somewhere else: not trusted to change a job. */
  senderUnverified?: boolean;
  /** Why: "authentication failed" or "Reply-To is another address". */
  senderNote?: string | null;
  /** Where the mail lives, kept with anything put in front of a person so it can be fetched again directly (never its text). */
  origin?: { mailboxId: string; providerId: string | null };
}

export interface Place { country: string; port: string | null; code: string | null }

/** Ports by name and alias, from the UN/LOCODE reference table, so "Busan", "Pusan" and "KRPUS" are the same place. */
export class PortIndex {
  private readonly byName = new Map<string, Place>();
  private readonly byCode = new Map<string, Place>();

  constructor(rows: Array<{ code: string; country: string; name: string }>) {
    for (const r of rows) {
      const names = String(r.name).split('|').map((n) => n.trim()).filter(Boolean);
      const place: Place = { country: r.country, port: titleCase(names[0] ?? r.code), code: r.code };
      this.byCode.set(r.code.toUpperCase(), place);
      for (const n of names) this.byName.set(norm(n), place);
    }
  }

  /** "Busan", "Busan, South Korea", "Port of Hamad", "KRPUS" or "Qatar" -> where it is. Null when unknown. */
  resolve(text: string): Place | null {
    const parts = text.split(/[,/]/).map((p) => norm(p)).filter(Boolean);
    let port: Place | null = null;
    let country: string | null = null;
    for (const p of parts) {
      const hit = this.byName.get(p) ?? this.byName.get(p.replace(/^port( of)? /, '')) ?? (/^[a-z]{5}$/.test(p) ? this.byCode.get(p.toUpperCase()) : undefined);
      if (hit && !port) port = hit;
      const c = COUNTRY_CODES[p] ?? (/^[a-z]{2}$/.test(p) && Object.values(COUNTRY_CODES).includes(p.toUpperCase()) ? p.toUpperCase() : undefined);
      if (c && !country) country = c;
    }
    if (port) return { ...port, country: port.country };
    return country ? { country, port: null, code: null } : null;
  }

  /**
   * Every distinct port that answers to this name: it is one of the port's names, or a whole-word part of one ("Doha" is in
   * "Hamad Port Doha" as well as being Doha port itself). More than one means the customer's word does not say which port.
   */
  candidates(text: string): Place[] {
    const q = norm(text.replace(/^port( of)? /i, ''));
    if (!q) return [];
    const found = new Map<string, Place>();
    for (const [alias, place] of this.byName) {
      if (alias === q || ` ${alias} `.includes(` ${q} `)) found.set(place.code ?? alias, place);
    }
    return [...found.values()];
  }

  /** Every alias, longest first (for finding places inside a sentence). */
  get names(): string[] {
    return [...this.byName.keys()].sort((a, b) => b.length - a.length);
  }
  placeFor(name: string): Place | undefined { return this.byName.get(name); }
}

export async function loadPortIndex(tx: Tx): Promise<PortIndex> {
  return new PortIndex((await tx.query(`SELECT code, country, name FROM ref_unlocode`)).rows);
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
