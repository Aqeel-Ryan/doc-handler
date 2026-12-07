'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Settings } from '@/lib/types';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

/**
 * The Admin's partner protection switch and its two cases (decision 16; off by default: decision 2). The Admin decides WHEN a coordinator is asked whether to send the company's protection document to a partner
 * before the booking confirmation: for NEW customers, and for existing customers booked with a NEW partner. The Admin sees no RFQ here and the Owner uploads the document itself.
 */
export function ProtectionSwitch({ s }: { s: Settings }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function set(patch: Record<string, boolean>) {
    setErr(null);
    const r = await apiFetch('/settings/system', json('PATCH', patch)).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  const on = s.partnerProtectionEnabled === true;
  return (
    <Card as="section" className="section-card" aria-labelledby="prot-h" data-testid="protection-switch">
      <h2 id="prot-h"><T>Partner protection document</T></h2>
      <p className="lead"><T>Optional. Before a booking confirmation goes to a partner, the coordinator can first send the company’s protection document, which the Owner uploads. Choose when the coordinator is asked.</T></p>
      <label className="switch-row">
        <span className="switch"><input type="checkbox" name="partnerProtectionEnabled" role="switch" checked={on} onChange={(e) => void set({ partnerProtectionEnabled: e.target.checked })} data-testid="protection-enabled" /><i /></span>
        <span className="switch-text"><b>{tr('Ask about the protection document')}</b></span>
      </label>
      {on && (
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }} data-testid="protection-cases">
          <legend className="visually-hidden"><T>When to ask</T></legend>
          <label className="choice-row"><input type="checkbox" name="protectionCaseNewCustomer" checked={s.protectionCaseNewCustomer === true} onChange={(e) => void set({ protectionCaseNewCustomer: e.target.checked })} data-testid="protection-case-customer" /><span><T>New customers</T></span></label>
          <label className="choice-row"><input type="checkbox" name="protectionCaseNewPartner" checked={s.protectionCaseNewPartner === true} onChange={(e) => void set({ protectionCaseNewPartner: e.target.checked })} data-testid="protection-case-partner" /><span><T>Existing customers booked with a new partner</T></span></label>
        </fieldset>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}
