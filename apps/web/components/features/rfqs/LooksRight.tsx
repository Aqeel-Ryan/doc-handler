'use client';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';
import type { Refusal as RefusalState } from '@/lib/check';

/** Confirms the request without drafting partner mail. The server checks readiness before advancing. */
export function LooksRight({ canEdit, started, busy, pending, onGo, onSave, onNotRfq, refusal }: { onNotRfq?: () => void; canEdit: boolean; started: boolean; busy: boolean; pending: boolean; onGo: () => void; onSave: () => void; refusal: RefusalState | null }) {
  const shown = refusal && (refusal.answer === 'start' || refusal.answer === null);
  return (
    <div className="stack" data-testid="looks-right-box">
      {shown && <p className="form-error" role="alert" data-testid="refusal-start">{refusal.text}</p>}
      {!started && <div><button type="button" className="button primary small" data-testid="looks-right" disabled={busy || !canEdit} onClick={onGo}><Icon name="check" size={16} /><T>Confirm request details</T></button>{onNotRfq && <> <button type="button" className="button small" data-testid="not-an-rfq" disabled={busy || !canEdit} onClick={onNotRfq}><T>Not an RFQ</T></button></>}</div>}
      {started && pending && canEdit && <div><button type="button" className="button primary small" data-testid="check-save" disabled={busy} onClick={onSave}><Icon name="check" size={16} /><T>Save these answers</T></button></div>}
    </div>
  );
}
