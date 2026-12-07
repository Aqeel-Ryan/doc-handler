'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/client';
import type { StepKey } from '@/lib/pane';
import type { ApprovalState } from '@/lib/approval';
import type { BookingData } from '@/lib/booking';
import type { Comparison, MarginPreview } from '@/lib/compare';
import type { RfqSuggestions } from '@/lib/learning';
import type { OutcomeData } from '@/lib/outcome';
import type { QuotationData } from '@/lib/quotation';
import type { Me, Partner, RfqDetail, Sourcing as SourcingData, Team } from '@/lib/types';

type SameAs = Array<{ id: string; reference: string; origin: string | null; destination: string | null; mode: string | null }>;
/** What the steps read: the same server routes the old pages read (GET only; nothing here writes). A part a step does not need stays as it was (undefined until first read). */
export interface PaneData {
  detail: RfqDetail | null; me: Me | null; people: Array<{ id: string; name: string }>;
  sourcing?: SourcingData | null; partners?: Partner[]; sameAs?: SameAs; suggestions?: RfqSuggestions | null;
  comparison?: Comparison | null; margin?: MarginPreview | null; quotation?: QuotationData | null;
  approvals?: ApprovalState | null; outcome?: OutcomeData | null; booking?: BookingData | null;
}

const get = async <T,>(path: string): Promise<T | null> => {
  const r = await apiFetch(path).catch(() => null);
  if (!r || !r.ok) return null;
  return (await r.json().catch(() => null)) as T | null;
};

/** Which reads each step needs (the outcome card on every step: an open RFQ can be lost, paused or cancelled whatever step it is on, as on the old RFQ page) (the rest are not asked: GET …/suggestions records what was SHOWN, decision 46, so it is read only when "Check the request" is on screen, as the old page did). */
export const NEEDS: Record<StepKey, ReadonlyArray<'sourcing' | 'partners' | 'sameAs' | 'compare' | 'quotation' | 'approvals' | 'outcome' | 'booking'>> = {
  check_request: ['sourcing', 'partners', 'sameAs', 'outcome'],
  ask_partners: ['sourcing', 'partners', 'outcome'],
  compare: ['sourcing', 'partners', 'compare', 'quotation', 'outcome'],
  price_quotation: ['sourcing', 'partners', 'compare', 'quotation', 'approvals', 'outcome'],
  send_quotation: ['quotation', 'approvals', 'outcome'],
  after_send: ['quotation', 'approvals', 'outcome'],
  won_protection: ['outcome', 'booking', 'approvals'],
  won_booking: ['outcome', 'booking', 'approvals'],
  won_handover: ['outcome', 'booking', 'approvals'],
  closed: ['outcome', 'booking'],
};

/**
 * Reads the RFQ for the step on screen, and again when asked (`reload`, after any act in the pane). While a read is under way the last answer stays on screen (nothing is unmounted, so a step's own
 * "Saved" or refusal stays where it is). `gone` is set when the RFQ is not there for this person (404).
 */
export function usePaneData(rfqId: string, step: StepKey): { data: PaneData; loaded: StepKey | null; gone: boolean; failed: boolean; reload: () => void; version: number } {
  const [data, setData] = useState<PaneData>({ detail: null, me: null, people: [] });
  const [loaded, setLoaded] = useState<StepKey | null>(null);
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const seq = useRef(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    const mine = ++seq.current;
    const id = encodeURIComponent(rfqId);
    void (async () => {
      const r = await apiFetch(`/rfqs/${id}`).catch(() => null);
      if (mine !== seq.current) return;
      if (!r) { setFailed(true); return; }
      if (r.status === 404 || r.status === 403) { setGone(true); return; }
      if (!r.ok) { setFailed(true); return; }
      const detail = (await r.json()) as RfqDetail;
      const need = new Set(NEEDS[step]);
      const [me, team, sourcing, partners, sameAs, comparison, margin, quotation, approvals, outcome, booking] = await Promise.all([
        get<Me>('/me'), get<Team>('/team'),
        need.has('sourcing') ? get<SourcingData>(`/rfqs/${id}/sourcing`) : undefined,
        need.has('partners') ? get<{ items: Partner[] }>('/partners') : undefined,
        need.has('sameAs') ? get<{ sources: SameAs }>(`/rfqs/${id}/repeat-sources`) : undefined,
        need.has('compare') ? get<Comparison>(`/rfqs/${id}/compare`) : undefined,
        need.has('compare') ? get<MarginPreview>(`/rfqs/${id}/margin`) : undefined,
        need.has('quotation') ? get<QuotationData>(`/rfqs/${id}/quotation`) : undefined,
        need.has('approvals') ? get<ApprovalState>(`/rfqs/${id}/approvals`) : undefined,
        need.has('outcome') ? get<OutcomeData>(`/rfqs/${id}/outcome`) : undefined,
        need.has('booking') ? get<BookingData>(`/rfqs/${id}/booking`) : undefined,
      ]);
      // "Check the request": what the server fills in from earlier reviews, only while the partners are not asked yet and this person may edit (as the old page)
      const started = (sourcing?.requests?.length ?? 0) > 0 || (!!sourcing && sourcing.stage !== 'new');
      const suggestions = step === 'check_request' && !started && detail.rfq.canEdit ? await get<RfqSuggestions>(`/rfqs/${id}/suggestions`) : undefined;
      if (mine !== seq.current) return;
      setFailed(false);
      setData((d) => ({
        ...d, detail, me: me ?? d.me,
        people: team ? (team.users ?? []).filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.displayName })) : d.people,
        ...(sourcing !== undefined ? { sourcing } : {}), ...(partners !== undefined ? { partners: partners?.items ?? [] } : {}), ...(sameAs !== undefined ? { sameAs: sameAs?.sources ?? [] } : {}),
        ...(comparison !== undefined ? { comparison } : {}), ...(margin !== undefined ? { margin } : {}), ...(quotation !== undefined ? { quotation } : {}),
        ...(approvals !== undefined ? { approvals } : {}), ...(outcome !== undefined ? { outcome } : {}), ...(booking !== undefined ? { booking } : {}),
        ...(suggestions !== undefined ? { suggestions } : step === 'check_request' ? { suggestions: null } : {}),
      }));
      setLoaded(step);
    })();
  }, [rfqId, step, version]);

  return { data, loaded, gone, failed, reload, version };
}
