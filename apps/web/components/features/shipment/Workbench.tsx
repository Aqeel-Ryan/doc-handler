'use client';
import { Icon } from '@/components/ui';
import { AutoRefresh } from './AutoRefresh';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { DOC_LABEL } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import type { ReviewItemData } from '@/lib/types';
import { itemHref, scopeQuery, type Walk } from '@/lib/walk';
import { withMsg } from '@/lib/flash';
import { SegmentedBar, ValuesBar, segmentStates } from './ReviewProgress';
import { BackLink } from '@/components/layout/BackLink';
import { GroupTable, type GroupBlock, type GroupDef } from '../review/GroupTable';
import { ContainerSections } from '../review/ContainerSections';
import { JobSteps, type JobStep } from '../review/JobSteps';
import { ProblemsStep, type DocProblem } from '../review/ProblemsStep';
import { RequestStep } from '../review/RequestStep';
import { PairingCard, type PairingItem } from '../review/PairingCard';
import { PdfViewer, type PageBox } from './PdfViewer';
import { SubtypeChoice, type SubtypeTask } from './SubtypeChoice';
import { T, TD, useTr } from '@/components/T';

type BBox = { x0: number; y0: number; x1: number; y1: number };
interface Field {
  id: string | null; path: string; label: string; value_raw: string | null; confidence: number; confidence_reasons: string[];
  source: string; page: number | null; bbox: BBox | null; is_critical: boolean;
  /** The text printed around the value where it was read (the line before it is usually the label). */
  snippet?: string | null;
  verifications: Array<{ verifier: string; status: string; detail: string | null }>;
  /** From the document catalogue: a value the document type may carry. */
  presence?: 'expected' | 'optional';
  /** Expected, asked for and not found. Shown as "Not on document". */
  notOnDocument?: boolean;
}
interface Data {
  document: { id: string; mime_type?: string | null; doc_type: string | null; doc_family: string | null; status: string; filename: string; shipment_id: string; shipment_reference: string; page_count: number | null;
    stage_timings: (Record<string, number | null> & { extract_cached?: boolean | null; ocr_source?: string | null }) | null };
  fields: Field[];
  /** Everything else printed on the document that no field holds: read-only, never checked against other documents. */
  details?: OtherDetail[];
  tasks: Array<{ id: string; kind: string; reason: { message?: string; fields?: Array<{ path: string }>; detected?: string; declared?: string } & SubtypeTask['reason'] }>;
  expected: string[];
  catalogue?: { version: 'v1' | 'v2'; missing: string[]; labels?: Record<string, string>; read: boolean; groups: Record<string, GroupDef> };
  /** Display label for each expected path. */
  labels?: Record<string, string>;
}
type Decision = { confirmed: boolean; value?: string | null; wrong?: boolean; removeItem?: boolean };
const CONTAINER_FIELD_RE = /^cargo\.containers\[(\d+)\]\.([a-z_]+)$/;
const CONTAINER_ITEM_RE = /^cargo\.containers\[(\d+)\]$/;
interface OtherDetail { label: string; value: string; page: number | null; bbox: BBox | null; low_ocr?: true }
const GROUP_RE = /^(commercial\.lines|packing\.lines|routing\.legs|cargo\.containers)\[(\d+)\]\.([a-z_]+)$/;

const STATUS_WORD: Record<string, string> = {
  received: 'Received', triage: 'Type not identified', extracting: 'Being read', review: 'To review', applied: 'Values confirmed', match_conflict: 'Check the shipment', rejected: 'Rejected', failed: 'Enter values by hand',
};

/** Causes the system recorded, in words about the document. Anything else stays under "Show details". */
function causeText(reasons: string[]): string | null {
  const out: string[] = [];
  for (const r of reasons) {
    if (/^OCR confidence/.test(r)) out.push('Low scan quality around this value');
    else if (/day\/month order/.test(r)) out.push('Day and month order is not clear on this document');
  }
  return out.length ? out.join(' · ') : null;
}

/** Segments of the progress bar go back to a visited item without a page reload. */
const SegLink: NonNullable<React.ComponentProps<typeof SegmentedBar>['Link']> = ({ children, ...p }) => <Link {...p}>{children}</Link>;

export interface WalkProps { walk: Walk; index: number; total: number; back: { href: string; label: string }; item: ReviewItemData | null }
const THRESHOLD = 0.95;
const LIST_PATHS = new Set(['cargo.hs_codes', 'cargo.containers', 'commercial.lines', 'charges.lines']);

/** `aside`: what to do about this document (its problems), shown above the values in the right-hand column. */
export function Workbench({ data, d, focusField, aside, review }: { data: Data; d: Dict; focusField?: string; aside?: React.ReactNode; review?: WalkProps }) {
  const tr = useTr();
  const router = useRouter();
  const started = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [showDetails, setShowDetails] = useState(false);
  const [showBoxes, setShowBoxes] = useState(false);
  const fields = useMemo<Field[]>(() => {
    const present = new Set(data.fields.map((f) => f.path.replace(/\[\d+\].*$/, '')));
    const cat = data.catalogue;
    // A document that was read: only expected values that were asked for and not found ("Not on document"). Optional ones that are absent are not shown.
    // A document nothing was read from: the values to type in, as before.
    const wanted = cat?.read ? cat.missing.filter((p) => !present.has(p)) : data.expected.filter((p) => !present.has(p) && !LIST_PATHS.has(p));
    const missing = wanted.map<Field>((p) => ({
      id: null, path: p, label: cat?.labels?.[p] ?? data.labels?.[p] ?? data.fields.find((f) => f.path === p)?.label ?? p.split('.').pop()!.replace(/_/g, ' '), value_raw: null, confidence: 0, confidence_reasons: ['not found on the document'],
      source: 'none', page: null, bbox: null, is_critical: false, verifications: [], notOnDocument: !!cat?.read,
    }));
    return [...data.fields, ...missing];
  }, [data]);
  const item = review?.item ?? null;
  // The values that need a decision: from the review item when walking, else anything below the threshold.
  const attention = useMemo(() => new Set<string>(item
    ? [...item.values.map((v) => v.path), ...item.to_enter.map((v) => v.path)]
    : fields.filter((f) => f.id && f.confidence < THRESHOLD).map((f) => f.path)), [item, fields]);
  const firstAttention = Math.max(0, fields.findIndex((f) => f.id === focusField || attention.has(f.path)));
  const [active, setActive] = useState(firstAttention);
  // Other details: open from the start when nothing needs a decision (then they are what there is to read).
  const details = data.details ?? [];
  const [showOther, setShowOther] = useState(() => attention.size === 0);
  /** The other detail shown on the document, until a value row is chosen again. */
  const [detailAt, setDetailAt] = useState<number | null>(null);
  useEffect(() => { setDetailAt(null); }, [active]);
  const detail = detailAt === null ? null : details[detailAt] ?? null;
  // Expected values the document does not have and nobody has to enter: folded away under one line.
  const notFound = (f: Field) => f.id === null && !attention.has(f.path);
  const notFoundCount = fields.filter(notFound).length;
  const firstNotFound = fields.findIndex(notFound); // the padded rows come last
  const [showNotFound, setShowNotFound] = useState(false);
  // The value being corrected, by path: moving to another row (Tab, click, j/k) leaves the edit instead of carrying its text along.
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  /** A value the server refused on save ("cargo.gross_weight_kg: no weight unit in …"), shown on its own row. */
  const [fieldErr, setFieldErr] = useState<{ path: string; text: string } | null>(null);
  const [skipped, setSkipped] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  /** What Save and next is doing, shown on the button: the step takes a moment and the screen must not look frozen. */
  const [stage, setStage] = useState<'checking' | 'leaving' | null>(null);
  /** Queued or being read: the empty values mean "not yet", not "could not be read". */
  const reading = data.document.status === 'received' || data.document.status === 'extracting';
  // The review is a job: values, then problems on this document, then ONE request per responsible party, then a summary.
  const [phase, setPhase] = useState<JobStep>('values');
  const [problems, setProblems] = useState<DocProblem[]>([]);
  const [outcome, setOutcome] = useState<{ asked: number; accepted: number; internal: number; sent: number; copied: number }>({ asked: 0, accepted: 0, internal: 0, sent: 0, copied: 0 });
  const [skippedSteps, setSkippedSteps] = useState<JobStep[]>([]);
  const goNext = useRef<(() => void) | null>(null);
  const triage = data.tasks.find((t) => t.kind === 'classification_triage');
  const subtype = data.tasks.find((t) => t.kind === 'subtype_choice');
  const [docType, setDocType] = useState(triage?.reason.detected ?? data.document.doc_type ?? '');
  const rows = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  // Block body: newer Chrome returns a Promise from scrollIntoView, and React would treat it as the cleanup.
  useEffect(() => {
    // Scroll only the field list, never the page: scrollIntoView also scrolled the window, so the
    // screen opened halfway down with the document out of view.
    const row = rows.current[active];
    const box = row?.closest<HTMLElement>('.fields');
    if (row && box) {
      const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top < b.top) box.scrollTop -= b.top - r.top;
      else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    }
  }, [active]);

  const cur = fields[active];
  // Moving onto a folded value (j/k) opens the section, so the active row is never hidden.
  const curNotFound = !!cur && cur.id === null && !attention.has(cur.path);
  useEffect(() => { if (curNotFound) setShowNotFound(true); }, [curNotFound]);
  const editing = editingPath !== null && editingPath === cur?.path;
  const decide = useCallback((path: string, dec: Decision) => {
    setDecisions((m) => ({ ...m, [path]: dec }));
    setFieldErr((e) => (e?.path === path ? null : e));
    setSkipped((m) => { if (!m[path]) return m; const n = { ...m }; delete n[path]; return n; });
  }, []);
  const skip = useCallback((path: string) => setSkipped((m) => ({ ...m, [path]: true })), []);
  const moveOn = useCallback((from: number) => {
    // Next value that still needs a decision (not confirmed, corrected or skipped), after this one, then from the top.
    // The value just handled counts as handled even though its state has not landed yet. Stay put when nothing is left.
    const handled = fields[from]?.path;
    const open = fields.map((f, i) => ({ f, i })).filter(({ f, i }) => i !== from && f.path !== handled && attention.has(f.path) && !decisions[f.path] && !skipped[f.path]);
    const target = open.find(({ i }) => i > from) ?? open[0];
    if (target) setActive(target.i);
  }, [fields, attention, decisions, skipped]);

  /** Saves the decisions made so far. Returns false when the server refused (the message says why). */
  const save = useCallback(async (clear = true): Promise<boolean> => {
    // An edit box still open counts as a correction: Save never drops what was typed.
    const all: Record<string, Decision> = editingPath ? { ...decisions, [editingPath]: { confirmed: true, value: draft.trim() === '' ? null : draft } } : decisions;
    const list = Object.entries(all).map(([path, dec]) => (dec.removeItem ? { path, removeItem: true } : { path, ...(dec.value === undefined ? {} : { value: dec.value }), ...(dec.wrong ? { wrong: true } : {}) }));
    if (list.length === 0) return true;
    setBusy(true);
    const r = await apiFetch(`/documents/${data.document.id}/review`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: list }),
    });
    setBusy(false);
    if (!r.ok) {
      const text: string = (await r.json().catch(() => null))?.message ?? 'The values could not be saved. Try again.';
      // "path: reason" names the value at fault: open it for editing on its own row instead of reporting it down here.
      const m = /^([\w.[\]*]+): (.+)$/.exec(text);
      const i = m ? fields.findIndex((f) => f.path === m[1]) : -1;
      if (m && i >= 0) {
        const f = fields[i]!;
        const dec = decisions[f.path];
        setFieldErr({ path: f.path, text: m[2]! });
        setDecisions((all) => { const n = { ...all }; delete n[f.path]; return n; });
        setActive(i);
        setDraft(typeof dec?.value === 'string' ? dec.value : f.value_raw ?? '');
        setEditingPath(f.path);
        setMsg(`Not saved: fix ${f.label} (highlighted above).`);
        requestAnimationFrame(() => rows.current[i]?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      } else setMsg(text);
      return false;
    }
    setFieldErr(null);
    // Moving on to another page: keep the decisions on screen until it loads, so the values never flash back to "To confirm".
    if (clear) { setEditingPath(null); setDecisions({}); }
    return true;
  }, [decisions, data.document.id, fields, editingPath, draft]);

  /** Save, then go to the next item of the walk (or the summary). Nothing here reloads the page. */
  /** Go on to the next item of the walk (or the summary of the walk). Nothing here reloads the page. */
  const advance = useCallback(async (leaveOpen: boolean) => {
    if (!review) return;
    setBusy(true);
    const here = data.document.id;
    const r = await apiFetch(`/review-items${scopeQuery(review.walk, here)}`);
    const open: ReviewItemData[] = r.ok ? await r.json() : [];
    // busy stays on until the next page replaces this one.
    const stillOpen = open.some((i) => i.document_id === here);
    const left = leaveOpen || stillOpen;
    const w: Walk = { ...review.walk, seen: [...review.walk.seen.filter((x) => x !== here), here], skip: left ? [...review.walk.skip.filter((x) => x !== here), here] : review.walk.skip.filter((x) => x !== here) };
    const upcoming = review.walk.scope === 'doc' ? undefined : open.find((i) => !w.seen.includes(i.document_id));
    const said = left ? 'Skipped for now. It stays in Review.' : 'Saved.';
    if (upcoming) return router.push(withMsg(itemHref(upcoming.document_id, w), said));
    // Last one: straight back to where the walk started (no stop at /review/done).
    const reviewed = Math.max(0, w.seen.length - w.skip.length);
    router.push(withMsg(w.from, `Review finished: ${reviewed} ${reviewed === 1 ? 'item' : 'items'} reviewed${w.skip.length ? `, ${w.skip.length} skipped (still in Review)` : ''}.`));
  }, [review, data.document.id, router]);
  goNext.current = () => { void advance(false); };

  /** Save the values, then the problems on this document (step 2), else straight on. */
  const next = useCallback(async (leaveOpen: boolean) => {
    if (!review) { if (await save()) { setMsg(`Saved ${Object.keys(decisions).length} value(s).`); router.refresh(); } return; }
    if (leaveOpen) return advance(true);
    const saved = Object.keys(decisions).length || editingPath ? 1 : 0;
    if (!(await save(false))) return;
    setBusy(true);
    setStage('checking');
    // The checks run after the save; give a problem they find a moment to appear before deciding there is none.
    let list: DocProblem[] = [];
    for (let i = 0; i < (saved ? 2 : 1); i++) {
      const pr = await apiFetch(`/documents/${data.document.id}/problems`);
      list = pr.ok ? await pr.json() : [];
      if (list.length || !saved || i === 1) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    if (list.length) { setBusy(false); setStage(null); setDecisions({}); setEditingPath(null); setProblems(list); setPhase('problems'); return; }
    setStage('leaving');
    await advance(false);
  }, [review, save, decisions, editingPath, data.document.id, router, advance]);

  const submit = useCallback(() => { void next(false); }, [next]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (triage || phase !== 'values') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (editing) {
        if (e.key === 'Escape') { setEditingPath(null); e.preventDefault(); }
        return;
      }
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (!cur) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); return; }
      switch (e.key) {
        case 'j': case 'ArrowDown': setActive((a) => Math.min(a + 1, fields.length - 1)); e.preventDefault(); break;
        case 'k': case 'ArrowUp': setActive((a) => Math.max(a - 1, 0)); e.preventDefault(); break;
        case 'Enter':
          if (tag === 'BUTTON' || tag === 'A') break; // a focused button does its own thing
          if (cur.value_raw !== null) { decide(cur.path, { confirmed: true }); moveOn(active); }
          else { setDraft(''); setEditingPath(cur.path); }
          e.preventDefault(); break;
        case 'e': setDraft(decisions[cur.path]?.value ?? cur.value_raw ?? ''); setEditingPath(cur.path); e.preventDefault(); break;
        case 's': if (attention.has(cur.path)) { skip(cur.path); moveOn(active); } break;
        case 'x': if (cur.id) decide(cur.path, { confirmed: true, value: null }); break;
        case 'w': if (cur.id && attention.has(cur.path)) { decide(cur.path, { confirmed: true, wrong: true }); moveOn(active); } break;
        case 'A':
          if (e.shiftKey) {
            setDecisions((m) => {
              const n = { ...m };
              for (const f of fields) if (f.id && f.confidence >= THRESHOLD && !n[f.path]) n[f.path] = { confirmed: true };
              return n;
            });
          }
          break;
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cur, editing, fields, decide, skip, moveOn, active, submit, decisions, triage, attention, phase]);

  async function saveType() {
    setBusy(true);
    const r = await apiFetch(`/documents/${data.document.id}/type`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc_type: docType }) });
    setBusy(false);
    if (r.ok) { setMsg('Type saved. Reading the document…'); router.refresh(); } else setMsg((await r.json()).message);
  }
  async function markChecked(taskId: string) {
    setBusy(true);
    const r = await apiFetch(`/review-tasks/${taskId}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
    setBusy(false);
    if (r.ok) { setMsg('Marked as checked.'); router.refresh(); } else setMsg((await r.json().catch(() => null))?.message ?? 'Try again.');
  }

  // Repeating groups (lines, legs, containers) are shown as compact tables; a cell is one value.
  const blocks = useMemo(() => {
    const out: Array<{ kind: 'row'; i: number } | ({ kind: 'group' } & GroupBlock)> = [];
    const seen = new Set<string>();
    fields.forEach((f, i) => {
      const m = GROUP_RE.exec(f.path);
      if (!m || !data.catalogue?.groups[m[1]!]) { out.push({ kind: 'row', i }); return; }
      const g = m[1]!;
      if (seen.has(g)) return;
      seen.add(g);
      const rows = new Map<number, Record<string, number>>();
      fields.forEach((x, xi) => { const mm = GROUP_RE.exec(x.path); if (mm && mm[1] === g) (rows.get(Number(mm[2])) ?? rows.set(Number(mm[2]), {}).get(Number(mm[2]))!)[mm[3]!] = xi; });
      const defCols = Object.keys(data.catalogue.groups[g]!.fields);
      const cols = defCols.filter((c) => [...rows.values()].some((r) => c in r));
      out.push({ kind: 'group', group: g, cols, rows: [...rows].sort((a, b) => a[0] - b[0]).map(([index, cells]) => ({ index, cells: Object.fromEntries(Object.entries(cells).map(([c, fi]) => [c, { fieldIndex: fi, value: null, state: 'plain' as const }])) })) });
    });
    return out;
  }, [fields, data.catalogue]);
  const cellState = (path: string): 'todo' | 'done' | 'skipped' | 'plain' | 'wrong' => {
    if (!attention.has(path)) return 'plain';
    const dec = decisions[path];
    return dec?.wrong ? 'wrong' : dec ? 'done' : skipped[path] ? 'skipped' : 'todo';
  };
  // Containers: values typed for container fields that have no stored row yet (a value or a whole container the reading missed),
  // and containers marked for removal. Both are decisions like any other and are saved with Save.
  const containerEdits = useMemo(() => {
    const stored = new Set(fields.map((f) => f.path));
    const added: Record<number, Record<string, string>> = {};
    const removed = new Set<number>();
    for (const [path, dec] of Object.entries(decisions)) {
      const item = CONTAINER_ITEM_RE.exec(path);
      if (item && dec.removeItem) { removed.add(Number(item[1])); continue; }
      const m = CONTAINER_FIELD_RE.exec(path);
      if (m && !stored.has(path) && typeof dec.value === 'string') (added[Number(m[1])] ??= {})[m[2]!] = dec.value;
    }
    return { added, removed };
  }, [decisions, fields]);
  const removeContainer = useCallback((index: number) => {
    setDecisions((m) => {
      // Decisions already made on this container's values go with it.
      const n = Object.fromEntries(Object.entries(m).filter(([p]) => !p.startsWith(`cargo.containers[${index}].`)));
      n[`cargo.containers[${index}]`] = { confirmed: true, removeItem: true };
      return n;
    });
    setEditingPath(null);
  }, []);
  const undoRemoveContainer = useCallback((index: number) => {
    setDecisions((m) => { const n = { ...m }; delete n[`cargo.containers[${index}]`]; return n; });
  }, []);
  const pairing = data.tasks.find((t) => t.kind === 'pairing');
  const plLine = (n: number) => `${fields.find((f) => f.path === `packing.lines[${n}].line_no`)?.value_raw ?? n + 1}: ${fields.find((f) => f.path === `packing.lines[${n}].description`)?.value_raw ?? 'line'}`;

  const total = attention.size;
  const done = [...attention].filter((p) => decisions[p] || (item && !item.values.some((v) => v.path === p) && !item.to_enter.some((v) => v.path === p))).length;
  const skippedN = [...attention].filter((p) => skipped[p] && !decisions[p]).length;
  const fileUrl = `/api/proxy/documents/${data.document.id}/file`;
  const docTitle = data.document.doc_type ? DOC_LABEL[data.document.doc_type] : data.document.doc_family === 'bill_of_lading' ? 'Bill of lading' : 'Document type not identified';
  const docNo = item?.document_no;

  /** One value: its label, what the document says, its state, and what can be done about it. Used for single values and for the active cell of a table. */
  const valueRow = (f: Field, i: number, compact?: boolean) => {
    const dec = decisions[f.path];
    const shown = dec?.value !== undefined ? dec.value : f.value_raw;
    const isAttn = attention.has(f.path);
    const editingRow = editingPath === f.path && i === active;
    const low = isAttn && !dec && !skipped[f.path];
    const failed = f.verifications.filter((v) => v.status === 'failed');
    const cause = low ? causeText(f.confidence_reasons ?? []) : null;
    const empty = f.notOnDocument ? <span className="muted"><T>Not on document</T></span> : reading ? <span className="muted"><T>Being read…</T></span> : data.catalogue?.read === false ? <span className="muted"><T>Not read: type it in</T></span> : <span className="muted"><T>Not on document</T></span>;
    return (
      <div
        data-testid="field-row" data-path={f.path}
        data-not-found={notFound(f) || undefined}
        ref={(el) => { rows.current[i] = el; }}
        tabIndex={isAttn && !compact ? 0 : -1}
        onFocus={() => { if (isAttn) setActive(i); }}
        className={`frow ${i === active && !detail ? 'active' : ''} ${low ? 'low' : ''} ${dec ? 'done' : ''} ${skipped[f.path] && !dec ? 'skipped' : ''} ${f.notOnDocument ? 'absent' : ''} ${fieldErr?.path === f.path ? 'error' : ''}`}
        onClick={() => { setActive(i); setDetailAt(null); }}
      >
        <div>
          <div className="label"><TD>{f.label}</TD> {f.is_critical && <span className="req" title={tr('Important: checked against the other documents')} aria-label={tr('important')}>*</span>} {f.page ? <span className="muted"><T>· page</T> {f.page}</span> : null} {showDetails && <span className="mono muted">{f.path}</span>}</div>
          {editingRow ? (
            <input
              autoFocus
              value={draft}
              aria-label={tr('{label}: correct value', { label: f.label })}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  decide(f.path, { confirmed: true, value: draft.trim() === '' ? null : draft });
                  setEditingPath(null);
                  moveOn(i);
                  e.preventDefault();
                }
              }}
            />
          ) : (
            <div className="value">{shown ?? empty}</div>
          )}
        </div>
        <div style={{ textAlign: 'end' }}>
          {isAttn && <span className={`pill ${dec ? (dec.wrong ? 'flag' : 'ok') : skipped[f.path] ? '' : 'flag'}`}>{dec ? (dec.wrong ? tr('Overwritten') : dec.value !== undefined ? tr('Edited') : tr('Confirmed')) : skipped[f.path] ? tr('Skipped') : tr('To confirm')}</span>}
          {showDetails && !isAttn && f.id && <span className="pill tick">{f.confidence.toFixed(2)}</span>}
          {failed.length > 0 && <div className="small" style={{ color: 'var(--danger)' }}>{showDetails ? tr('{v0} failed', { v0: failed.map((v) => v.verifier).join(', ') }) : tr('Reported under Problems after you confirm')}</div>}
        </div>
        {isAttn && dec && !editingRow && (
          <div className="value-actions">
            {/* Change a value already decided: the decision is undone and the value opens for editing with what was decided. */}
            <button type="button" tabIndex={-1} className="btn small" title={tr('Change this value')} onClick={(e) => {
              e.stopPropagation();
              setDecisions((m) => { const n = { ...m }; delete n[f.path]; return n; });
              setActive(i); setDraft(shown ?? ''); setEditingPath(f.path);
            }}><T>Edit</T></button>
          </div>
        )}
        {isAttn && !dec && (
          <div className="value-actions">
            {(editingRow || f.value_raw !== null) && <button type="button" tabIndex={-1} className="btn small primary" onClick={(e) => {
              e.stopPropagation();
              // With the edit box open, Confirm saves what was typed (same as Enter), not the value as first read.
              if (editingRow) { decide(f.path, { confirmed: true, value: draft.trim() === '' ? null : draft }); setEditingPath(null); }
              else decide(f.path, { confirmed: true });
              moveOn(i);
            }}><T>Confirm</T></button>}
            {!editingRow && <button type="button" tabIndex={-1} className="btn small" title={tr('We misread it — edit the value')} onClick={(e) => { e.stopPropagation(); setActive(i); setDraft(f.value_raw ?? ''); setEditingPath(f.path); }}><T>Edit</T></button>}
            {!skipped[f.path] && <button type="button" tabIndex={-1} className="btn small" onClick={(e) => { e.stopPropagation(); skip(f.path); moveOn(i); }}><T>Skip for now</T></button>}
            {f.value_raw !== null && f.id && <button type="button" tabIndex={-1} className="btn small" title={tr('We read it right; the document itself is wrong and its issuer must fix it')} onClick={(e) => { e.stopPropagation(); decide(f.path, { confirmed: true, wrong: true }); moveOn(i); }}><T>Overwrite</T></button>}
          </div>
        )}
        {fieldErr?.path === f.path && <div className="field-error" role="alert"><Icon name="alert" size={16} />{fieldErr.text}<T>. Fix the value and press Enter.</T></div>}
        {cause && <div className="reasons">{cause}</div>}
        {showDetails && low && f.confidence_reasons?.length > 0 && <div className="reasons mono">{f.confidence_reasons.join(' · ')}</div>}
        {failed.length > 0 && i === active && showDetails && <div className="reasons" style={{ color: 'var(--danger)' }}>{failed.map((v) => v.detail).join(' · ')}</div>}
      </div>
    );
  };

  return (
    <div className="wb-page" data-testid="review-page">
      <div className="wb-top">
      {review && (
        <div className="review-head">
          <BackLink href={review.back.href}>{review.back.label}</BackLink>
          <SegmentedBar
            states={segmentStates(review.walk.seen, review.walk.skip, review.index, review.total)} index={review.index} Link={SegLink}
            hrefs={review.walk.seen.slice(0, review.index - 1).map((id, i) => itemHref(id, { ...review.walk, seen: review.walk.seen.slice(0, i), skip: review.walk.skip.filter((x) => x !== id) }))}
          />
          <JobSteps current={phase} skipped={skippedSteps} />
        </div>
      )}
      <AutoRefresh active={reading} everyMs={3000} />
      {reading && <p className="notice info" role="status"><T>MARSA is still reading this document. Its values appear here in a moment; no need to type them in.</T></p>}
      <div className="page-head">
        <h1>{docTitle}{docNo ? ` ${docNo}` : ''}</h1>
        <Link className="muted" href={`/shipments/${data.document.shipment_id}`}>{data.document.shipment_reference}</Link>
        <span className="mono small muted">{data.document.filename}</span>
        <span className={`pill ${data.document.status}`}>{STATUS_WORD[data.document.status] ?? data.document.status}</span>
        <label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', minBlockSize: 44, marginInlineStart: 'auto' }}>
          <input type="checkbox" checked={showDetails} onChange={(e) => setShowDetails(e.target.checked)} style={{ inlineSize: 20, blockSize: 20 }} />
          <T>Show details</T>
        </label>
      </div>
      {showDetails && (
        <p className="mono small muted" style={{ marginBlockStart: -8 }}>
          {data.document.stage_timings?.total_s != null && (
            <span title={stageTitle(data.document.stage_timings)}><T>processed in</T> {data.document.stage_timings.total_s.toFixed(1)} s · {stageTitle(data.document.stage_timings)} · </span>
          )}
          <span title={tr('your review time; target under 40 s per document')}><T>your time</T> {elapsed}s</span>
        </p>
      )}
      </div>
      {subtype && <SubtypeChoice documentId={data.document.id} task={subtype} />}
      {data.tasks.filter((t) => t.kind !== 'classification_triage' && t.kind !== 'subtype_choice' && t.kind !== 'extraction_review').map((t) => (
        <div key={t.id} className="notice" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minInlineSize: 200 }}>{t.reason.message}</span>
          {t.kind === 'manual_verification' && !(t.reason as { kind?: string }).kind?.startsWith('cannot') && <button className="button" disabled={busy} onClick={() => markChecked(t.id)}><T>Mark as checked</T></button>}
          {t.kind === 'match_conflict' && <button className="button" disabled={busy} onClick={() => markChecked(t.id)}><T>Keep on this shipment</T></button>}
        </div>
      ))}
      {triage && (
        <div className="notice info">
          <div style={{ marginBlockEnd: 8 }}><b><T>Document type not identified.</T></b> <T>Select the type to continue.</T>{item?.closest && DOC_LABEL[item.closest] ? tr(' Closest match: {v0}.', { v0: DOC_LABEL[item.closest] }) : ''}</div>
          <form className="inline" onSubmit={(e) => { e.preventDefault(); saveType(); }}>
            <select value={docType} onChange={(e) => setDocType(e.target.value)} aria-label={d.documentType}>
              <option value="" disabled>{d.documentType}</option>
              {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button className="btn primary" disabled={!docType || busy}><T>Save type</T></button>
          </form>
        </div>
      )}
      <div className="workbench">
        <PdfViewer url={fileUrl} page={detail?.page ?? cur?.page ?? 1} bbox={detail ? detail.bbox : cur?.bbox ?? null} mime={data.document.mime_type} filename={data.document.filename}
          boxes={showBoxes ? fields.filter((f) => f.bbox && f.page).map((f): PageBox => ({ key: f.path, page: f.page!, bbox: f.bbox!, label: `${f.label}: ${f.value_raw ?? ''}` })) : undefined}
          onPickBox={(path) => { const i = fields.findIndex((f) => f.path === path); if (i >= 0) { setDetailAt(null); setActive(i); } }} />
        <div className="workbench-side">
          {aside}
          {cur && !detail && (
            <div className="notice info small evidence" role="note" data-testid="evidence" data-path={cur.path} style={{ margin: '0 0 12px' }}>
              <b>{d.ev_where}</b>{' '}
              {cur.page ? fill(d.ev_page, { n: cur.page }) : d.ev_no_place}{' '}
              {cur.snippet ? <span className="mono" dir="auto" data-testid="evidence-snippet">{cur.snippet}</span> : cur.id ? <span className="muted">{d.ev_no_text}</span> : null}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBlockStart: 6, minBlockSize: 32 }}>
                <input type="checkbox" checked={showBoxes} onChange={(e) => setShowBoxes(e.target.checked)} style={{ inlineSize: 18, blockSize: 18 }} />
                {d.ev_boxes}
              </label>
            </div>
          )}
          {phase === 'problems' && (
            <ProblemsStep problems={problems} onDone={(r) => {
              setOutcome((o) => ({ ...o, asked: r.asked, accepted: r.accepted, internal: r.internal }));
              if (r.asked > 0) setPhase('request'); else { setSkippedSteps(['request']); setPhase('summary'); }
            }} />
          )}
          {phase === 'request' && (
            <RequestStep documentId={data.document.id} shipmentId={data.document.shipment_id} onDone={(r) => { setOutcome((o) => ({ ...o, sent: r.sent, copied: r.copied })); setPhase('summary'); }} />
          )}
          {phase === 'summary' && (
            <section className="panel job-panel" aria-labelledby="sum-h">
              <h2 id="sum-h"><T>Summary</T></h2>
              <div className="body">
                <ul className="summary-list">
                  <li>{Object.values(decisions).filter((x) => !x.wrong).length} <T>value</T>{Object.values(decisions).filter((x) => !x.wrong).length === 1 ? '' : 's'} <T>confirmed or corrected</T>{Object.values(decisions).some((x) => x.wrong) ? tr(', {length} marked wrong on the document', { length: Object.values(decisions).filter((x) => x.wrong).length }) : ''}.</li>
                  {outcome.accepted > 0 && <li>{outcome.accepted} <T>problem</T>{outcome.accepted === 1 ? '' : 's'} <T>accepted with a note.</T></li>}
                  {outcome.internal > 0 && <li>{outcome.internal} <T>problem</T>{outcome.internal === 1 ? '' : 's'} <T>we will fix ourselves.</T> {outcome.internal === 1 ? tr('It stays') : tr('They stay')} <T>open on the shipment.</T></li>}
                  {outcome.asked > 0 && <li>{outcome.sent > 0 ? tr('{sent} request{v1} sent.', { sent: outcome.sent, v1: outcome.sent === 1 ? '' : 's' }) : outcome.copied > 0 ? tr('{copied} request{v1} copied; waiting on the reply.', { copied: outcome.copied, v1: outcome.copied === 1 ? '' : 's' }) : tr('The correction request is not sent yet. It stays on the shipment.')}</li>}
                </ul>
                <div className="actions"><button className="btn primary" disabled={busy} onClick={() => goNext.current?.()}><T>Next item</T></button></div>
              </div>
            </section>
          )}
          {phase === 'values' && pairing && (
            <PairingCard documentId={data.document.id} items={(pairing.reason as { items?: PairingItem[] }).items ?? []} describe={plLine} />
          )}
          {phase === 'values' && (
          <div className="panel fields">
            {total > 0 && (
              <div className="values-head">
                <div className="values-title">
                  <b>{item?.to_enter.length ? tr('Values to enter') : tr('Values to confirm')} · {done} <T>of</T> {total}</b>
                  {skippedN > 0 && <span className="small muted">{skippedN} <T>skipped</T></span>}
                </div>
                <ValuesBar done={done} total={total} label={tr('Values confirmed in this item')} />
              </div>
            )}
            {blocks.map((blk) => {
              if (blk.kind === 'group') {
                const def = data.catalogue!.groups[blk.group]!;
                const filled: GroupBlock = { ...blk, rows: blk.rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).map(([c, cell]) => {
                  const f = fields[cell.fieldIndex]!; const dec = decisions[f.path];
                  return [c, { ...cell, value: dec?.value !== undefined ? dec.value : f.value_raw, state: cellState(f.path) }];
                })) })) };
                if (blk.group === 'cargo.containers') {
                  return (
                    <ContainerSections key={blk.group} block={filled} def={def}
                      renderRow={(fi) => valueRow(fields[fi]!, fi)}
                      valueOf={(fi) => { const f = fields[fi]!; const dec = decisions[f.path]; return dec?.value !== undefined ? dec.value : f.value_raw; }}
                      added={containerEdits.added} removed={containerEdits.removed}
                      onAddValue={(index, sub, value) => decide(`cargo.containers[${index}].${sub}`, { confirmed: true, value })}
                      onAddContainer={(index, number) => decide(`cargo.containers[${index}].number`, { confirmed: true, value: number })}
                      onRemove={removeContainer} onUndoRemove={undoRemoveContainer} />
                  );
                }
                const activeIn = filled.rows.some((r) => Object.values(r.cells).some((c) => c.fieldIndex === active));
                return (
                  <div key={blk.group} className="group-block">
                    <GroupTable block={filled} def={def} active={active} onSelect={(fi) => { setActive(fi); setEditingPath(null); }} />
                    {activeIn && cur && valueRow(cur, active, true)}
                  </div>
                );
              }
              const f = fields[blk.i]!;
              const toggle = blk.i === firstNotFound && (
                <button key="not-found" type="button" className="not-found-toggle" aria-expanded={showNotFound} onClick={() => setShowNotFound((v) => !v)}>
                  <span aria-hidden>{showNotFound ? '▾' : '▸'}</span> <T>Not found in the document (</T>{notFoundCount})
                  <span className="small muted">{showNotFound ? tr('Hide') : tr('Show to add a value')}</span>
                </button>
              );
              if (notFound(f) && !showNotFound) return toggle || null;
              return <Fragment key={f.path}>{toggle}{valueRow(f, blk.i)}</Fragment>;
            })}
            {details.length > 0 && (
              <>
                <button type="button" className="not-found-toggle" aria-expanded={showOther} onClick={() => setShowOther((v) => !v)}>
                  <span aria-hidden>{showOther ? '▾' : '▸'}</span> <T>Other details on this document (</T>{details.length})
                  <span className="small muted">{showOther ? tr('Hide') : tr('Show')}</span>
                </button>
                {showOther && details.map((x, k) => (
                  <button key={k} type="button" className={`frow detail ${detailAt === k ? 'active' : ''}`} title={tr('Show on the document')} onClick={() => setDetailAt(k)}>
                    <span>
                      <span className="label">{x.label}{x.page ? <span className="muted"> <T>· page</T> {x.page}</span> : null}</span>
                      <span className="value">{x.value}</span>
                    </span>
                    {x.low_ocr && <span className="reasons"><T>Low scan quality around this value</T></span>}
                  </button>
                ))}
              </>
            )}
            <div className="body" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', position: 'sticky', bottom: 0, background: 'var(--panel)', borderBlockStart: '1px solid var(--line)' }}>
              <button className="btn primary" disabled={busy || triage !== undefined || subtype !== undefined} title={subtype ? tr('Choose draft or final first') : undefined} onClick={submit}>{stage === 'checking' ? tr('Checking…') : stage === 'leaving' ? tr('Opening next…') : busy ? tr('Saving…') : review ? tr('Save and next') : tr('Save')}</button>
              {review && <button className="btn" disabled={busy} onClick={() => { void next(true); }}><T>Skip item</T></button>}
              <span className="small muted">{Object.keys(decisions).length} <T>decided</T>{total ? tr(' · {v0} to confirm', { v0: total - done - skippedN }) : ''}</span>
              {msg && <span className="small" role="status">{msg}</span>}
            </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

const STAGE_LABEL: Record<string, string> = {
  cleanup_s: 'Cleaning the image', ocr_s: 'Reading the text', classify_s: 'Sorting the document', extract_s: 'Reading the values',
  vision_s: 'Vision cross-check', validators_s: 'Validators',
};
/** Hover text: seconds per pipeline stage, stages that did not run left out. */
function stageTitle(t: Record<string, number | null> & { extract_cached?: boolean | null; ocr_source?: string | null }): string {
  const lines = Object.entries(STAGE_LABEL).flatMap(([k, label]) => {
    if (k === 'extract_s' && t.extract_cached) return [`${label}: cached (no model call)`];
    return t[k] == null ? [] : [`${label}: ${t[k]!.toFixed(1)} s`];
  });
  return [...lines, t.ocr_source ? `Text from ${t.ocr_source}` : null].filter(Boolean).join('\n');
}
