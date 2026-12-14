'use client';
import { usePaneMessage, useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { NOT_PRICED_WORDS, type SheetQuotesResult } from '@/lib/rates';
import { Icon } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';

/** "Use my rate sheets": prices this RFQ's lane from the active sheets and adds the prices (labelled with the sheet) to the partner prices. Nothing is sent to anyone. */
export function UseSheets({ rfqId }: { rfqId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // kept by the pane: the first price moves the work to "Compare prices"; this answer stays on screen there
  const [res, setRes] = usePaneMessage<SheetQuotesResult>(`use-sheets:${rfqId}`);

  async function go() {
    setBusy(true); setErr(null); setRes(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/sheet-quotes`, json('POST', {})).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    setRes((await r.json()) as SheetQuotesResult);
    router.refresh();
  }
  const none = res && res.created === 0 && res.unchanged === 0;
  return (
    <div className="stack" data-testid="use-sheets">
      <div><button type="button" className="button" disabled={busy} data-testid="use-sheets-button" onClick={() => void go()}><Icon name="table" /><T>Use my rate sheets</T></button></div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {res && (
        <div className="stack" role="status" data-testid="use-sheets-result">
          {!none && <p className="status-line ok" style={{ margin: 0 }}><Icon name="check" size={18} /><T vars={{ made: res.created, same: res.unchanged, aside: res.superseded }}>{'Prices from your rate sheets: {made} new, {same} unchanged, {aside} set aside.'}</T></p>}
          {none && res.problem === 'places_not_confirmed' && <p className="notice" style={{ margin: 0 }}><T>Confirm the origin and destination places first: a rate sheet is matched on them.</T></p>}
          {none && !res.problem && res.sheets === 0 && res.outOfDate.length === 0 && <p className="notice" style={{ margin: 0 }}><T>You have no active rate sheet for this mode.</T></p>}
          {none && !res.problem && res.matched === 0 && res.sheets > 0 && <p className="notice" style={{ margin: 0 }}><T>No line of your rate sheets matches this lane: the places, the container size or truck type, and the mode must all match.</T></p>}
          {(res.byLane?.length ?? 0) > 1 && (
            <ul className="plain-list" data-testid="use-sheets-by-lane">
              {res.byLane!.map((l) => (
                <li key={l.laneId} data-testid="use-sheets-lane" data-lane={l.seq} data-priced={l.priced ? 'yes' : 'no'}>
                  {l.priced ? <T vars={{ n: l.seq, made: l.created, same: l.unchanged }}>{'Lane {n}: priced from your rate sheets ({made} new, {same} unchanged).'}</T>
                    : l.reason === 'no_sheet' ? <T vars={{ n: l.seq }}>{'Lane {n}: not priced. You have no active rate sheet for this mode.'}</T>
                    : l.reason === 'places_not_confirmed' ? <T vars={{ n: l.seq }}>{'Lane {n}: not priced. Confirm its places first.'}</T>
                    : l.reason === 'not_priced' ? <T vars={{ n: l.seq }}>{'Lane {n}: not priced. A line matched, but it could not be priced for this cargo.'}</T>
                    : l.reason === 'out_of_date' ? <T vars={{ n: l.seq }}>{'Lane {n}: not priced. The sheets for this mode do not cover today or the ready date.'}</T>
                    : <T vars={{ n: l.seq }}>{'Lane {n}: not priced. No line of your rate sheets matches this lane.'}</T>}
                </li>
              ))}
            </ul>
          )}
          {res.outOfDate.length > 0 && <p className="notice" style={{ margin: 0 }}><T vars={{ names: res.outOfDate.map((s) => `${s.sheetName} (${s.validFrom} - ${s.validTo ?? '...'})`).join('; ') }}>{'These sheets do not cover today or the ready date, so they were not used: {names}.'}</T></p>}
          {res.notPriced.map((n, i) => (
            <p key={i} className="notice" style={{ margin: 0 }} data-testid="use-sheets-not-priced" dir="auto">
              <T vars={{ line: n.lineNo, sheet: n.sheetName }}>{'Line {line} of “{sheet}” could not be priced:'}</T> {NOT_PRICED_WORDS[n.code] ? <TD>{NOT_PRICED_WORDS[n.code]!}</TD> : n.why}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
