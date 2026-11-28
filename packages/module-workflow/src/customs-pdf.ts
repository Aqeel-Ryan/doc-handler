import type { FilingPack, PackField } from '@marsa/kernel';
import { pdfEscape as esc, pdfFonts, pdfValue as v, renderHtmlPdf } from './sales/quote-pdf.ts';

/**
 * Two customs documents as bilingual PDFs, drawn by the same headless Chromium as the quotation (so Arabic and Latin mix correctly on one line):
 *  - the filing pack summary: what the declarant enters in the national system by hand, English labels on the left, Arabic labels on the right;
 *  - the per-customer audit pack: every audited declaration of the customer with its checks and what was decided.
 * MARSA files nothing; both say so.
 */
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  ${pdfFonts()}
  @page { size: A4; margin: 14mm; }
  body { font-family: 'MarsaSans', 'MarsaArabic', sans-serif; font-size: 10.5px; color: #12212b; margin: 0; }
  h1 { font-size: 18px; margin: 0 0 2px; } h2 { font-size: 13px; margin: 16px 0 4px; border-bottom: 1px solid #b9c4cc; padding-bottom: 2px; }
  .note { color: #475967; font-size: 10px; margin: 2px 0 8px; }
  table { width: 100%; border-collapse: collapse; } td, th { border-bottom: 1px solid #e0e6ea; padding: 3px 5px; vertical-align: top; text-align: start; }
  td.v { font-weight: 700; width: 42%; } td.ar { direction: rtl; text-align: right; font-family: 'MarsaArabic', 'MarsaSans', sans-serif; width: 29%; } td.l { width: 29%; }
  .miss { color: #a4262c; font-weight: 700; } th { background: #eef2f5; font-size: 9.5px; }
</style></head><body>${body}</body></html>`;

const rows = (fs: PackField[]) => fs.filter((f) => f.value || f.required).map((f) => `<tr><td class="l">${esc(f.label)}</td><td class="v">${f.value ? v(f.value) : '<span class="miss">—</span>'}${f.source ? `<div class="note">${esc(f.source)}</div>` : ''}</td><td class="ar" lang="ar">${esc(f.labelAr)}</td></tr>`).join('');

export function filingPackHtml(p: FilingPack): string {
  return page(`${p.system.name} · ${p.reference}`, `
    <h1>${esc(p.system.name)} · ${v(p.reference)}</h1>
    <p class="note">${esc(p.reviewNote)}</p>
    <p class="note">Prepared by MARSA; MARSA has filed nothing. · أعدّها MARSA ولم تقدّم MARSA أي بيان. · ${esc(new Date(p.generatedAt).toISOString().slice(0, 16).replace('T', ' '))} UTC</p>
    <table><tbody>${rows(p.header)}</tbody></table>
    ${p.lines.map((l) => `<h2>Line ${l.no} · البند ${l.no}</h2><table><tbody>${rows(l.fields)}</tbody></table>`).join('')}
    <h2>Totals · الإجماليات</h2><table><tbody>${rows(p.totals)}</tbody></table>
    ${p.missing.length ? `<p class="miss">Still missing · ما زال ناقصًا: ${p.missing.map((m) => esc(m)).join('; ')}</p>` : ''}`);
}
export const filingPackPdf = (p: FilingPack): Promise<Buffer> => renderHtmlPdf(filingPackHtml(p));

/** The rows are those of customerAuditPack: a header row, then job, declaration, audited, check, subject, result, grade, title, detail, decision, reason. */
export function auditPackHtml(customer: string, rowsIn: string[][], generatedAt: Date, trail: string[][] = []): string {
  const [, ...data] = rowsIn;
  const GRADE: Record<string, string> = { critical: 'critical · حرج', high: 'high · مرتفع', medium: 'medium · متوسط', low: 'low · منخفض' };
  const RESULT: Record<string, string> = { pass: 'pass · مطابق', fail: 'fail · غير مطابق', na: 'n/a · لا ينطبق' };
  const byJob = new Map<string, string[][]>();
  for (const r of data) byJob.set(`${r[0]} · ${r[1] || '—'} · ${r[2]?.slice(0, 10) ?? ''}`, [...(byJob.get(`${r[0]} · ${r[1] || '—'} · ${r[2]?.slice(0, 10) ?? ''}`) ?? []), r]);
  return page(`Audit pack · ${customer}`, `
    <h1>Post-filing audit pack · ملف تدقيق ما بعد التقديم</h1>
    <p class="note">${v(customer)} · ${esc(generatedAt.toISOString().slice(0, 16).replace('T', ' '))} UTC · ${byJob.size} declaration${byJob.size === 1 ? '' : 's'} · ${data.length} checks</p>
    ${[...byJob.entries()].map(([title, rs]) => `<h2>${v(title)}</h2><table><thead><tr><th>Check · الفحص</th><th>Result · النتيجة</th><th>Grade · الدرجة</th><th>Detail · التفاصيل</th><th>Decision · القرار</th></tr></thead><tbody>${rs.map((r) => `<tr><td>${v(r[7])}</td><td>${esc(RESULT[r[5] ?? ''] ?? r[5] ?? '')}</td><td>${esc(GRADE[r[6] ?? ''] ?? r[6] ?? '')}</td><td>${v(r[8])}</td><td>${v([r[9], r[10]].filter(Boolean).join(': '))}</td></tr>`).join('')}</tbody></table>`).join('')}
    ${trail.length > 1 ? `<h2>AI decision trail · سجل قرارات الذكاء الاصطناعي</h2><table><thead><tr><th>Job</th><th>Kind</th><th>By · الجهة</th><th>Certainty</th><th>Decision · القرار</th></tr></thead><tbody>${trail.slice(1).map((r) => `<tr><td>${v(r[0])}</td><td>${esc(r[1] ?? '')}</td><td>${esc([r[2], r[3]].filter(Boolean).join(' '))}</td><td>${esc(r[5] ?? '')}</td><td>${esc([r[7], r[8] ? `by ${r[8]}` : '', r[9], r[10]].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table>` : ''}
    <p class="note">Prepared by MARSA from the checks recorded on each declaration. · أعدّها MARSA من الفحوصات المسجّلة على كل بيان.</p>`);
}
export const auditPackPdf = (customer: string, rows: string[][], at: Date, trail: string[][] = []): Promise<Buffer> => renderHtmlPdf(auditPackHtml(customer, rows, at, trail));
