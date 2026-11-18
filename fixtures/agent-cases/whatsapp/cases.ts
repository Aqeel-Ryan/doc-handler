/**
 * The WhatsApp case files (fixtures/agent-cases/whatsapp/cases/<id>.json): their shape and a loader. No database here;
 * seed.ts puts a case into the test database.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bbox, FileSpec } from './files.ts';

export const CASE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cases');
export const CASE_IDS = fs.readdirSync(CASE_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

type FieldSpec = [raw: string, type: string, confidence?: number];
export interface HoldSpec { path: string; reasons: string[]; page?: number; bbox?: Bbox }
type PageSpec = Extract<FileSpec, { kind: 'png' }>;
export interface DocSpec {
  key: string;
  docType: string | null;
  fields: Record<string, FieldSpec>;
  status?: string;
  filename?: string;
  mimeType?: string;
  /** The envelope's source: manual_upload (default), email or whatsapp. */
  source?: 'manual_upload' | 'email' | 'whatsapp';
  holds?: HoldSpec[];
  /** The stored page. boxes "holds": one dark box at each held field's bbox. */
  file?: { name: string; spec: Omit<PageSpec, 'boxes'> & { boxes?: PageSpec['boxes'] | 'holds' } };
  /** An untyped document: the classifier's two candidates, best first. */
  classification?: { candidates: Array<{ docType: string; confidence: number; source: 'heuristic' | 'llm' }> };
  /** Added after reconciliation and cards (a file that arrived later). */
  afterReconcile?: boolean;
}
/** address "auto": the seeder gives a fresh number per seed (fixtureNumber); a sim address is always sim:<user id>. */
export interface UserSpec { key: string; role: string; displayName: string; channels: Array<{ kind: 'whatsapp' | 'whatsapp_sim'; address: string; verified: boolean }> }
export interface ShipmentSpec {
  reference: string; owner: string; documents: DocSpec[];
  contacts: Array<{ party_role: string; name: string; email: string }>;
  deadlines: Array<{ kind: string; dueAt: string }>;
  createdAt?: string;
}
/** A party the company keeps, with the spellings a person confirmed (entity_alias, confirmed_at set when confirmed). */
export interface PartySpec { name: string; aliases: Array<{ alias: string; confirmed: boolean }> }
export interface CompanySpec { key: string; name: string; users: UserSpec[]; shipments: ShipmentSpec[]; parties?: PartySpec[] }
export interface CorrectionSpec { key: string; shipment: string; replaces: string; document: DocSpec; viaChase?: string }
export interface ForwardSpec { name: string; spec: FileSpec; meanLuminanceBelow?: number }
export interface InboundStep { id: string; from: string; template: string; vars: Record<string, string>; repeat?: number }
export interface CaseFile {
  id: string; title: string; covers: string[]; now: string;
  companies: CompanySpec[];
  after: {
    reconcile: boolean; raiseCards: boolean;
    /** Log every waiting card as delivered on this channel (the old all-at-once delivery), in subject-key order. */
    deliver?: { user: string; kind: 'whatsapp' | 'whatsapp_sim' };
    /** A colleague answers this card on the web before the case starts. */
    handledOnWeb?: { card: string; option: string; by: string };
  };
  corrections?: CorrectionSpec[];
  forwards?: ForwardSpec[];
  inbound: InboundStep[];
  expect: { seeded: Record<string, any>; acceptance: Record<string, any> };
}

export function loadCase(id: string): CaseFile {
  return JSON.parse(fs.readFileSync(path.join(CASE_DIR, `${id}.json`), 'utf8')) as CaseFile;
}
