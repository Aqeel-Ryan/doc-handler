'use client';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';
import type { Refusal as RefusalState } from '@/lib/check';

/**
 * "Looks right, ask the partners" (decision 23, merge 1): ONE button that posts every answer on the screen (POST /rfqs/:id/check-request, `start` included) and makes the partner drafts. The server runs each answer's own
 * check in one transaction (all or nothing) and the readiness check still decides: a request that is not ready is refused with the missing fields, beside the button. The Send of the partner requests stays a separate step, below.
 * Once the partners were asked the button is gone; if answers are still open on the screen (a name or address confirmed later) a plain "Save these answers" button posts them without asking again.
 */
export function LooksRight({ canEdit, started, busy, pending, onGo, onSave, refusal }: { canEdit: boolean; started: boolean; busy: boolean; pending: boolean; onGo: () => void; onSave: () => void; refusal: RefusalState | null }) {
  const shown = refusal && (refusal.answer === 'start' || refusal.answer === null);
  return (
    <div className="stack" data-testid="looks-right-box">
      {started && <p className="status-line ok" role="status" data-testid="asked-partners"><Icon name="check" size={18} /><T>The partners were asked. Read each request below, then send it.</T></p>}
      {shown && <p className="form-error" role="alert" data-testid="refusal-start">{refusal.text}</p>}
      {!started && <div><button type="button" className="button primary" data-testid="looks-right" disabled={busy || !canEdit} onClick={onGo}><Icon name="check" /><T>Looks right, ask the partners</T></button></div>}
      {started && pending && canEdit && <div><button type="button" className="button primary" data-testid="check-save" disabled={busy} onClick={onSave}><Icon name="check" /><T>Save these answers</T></button></div>}
    </div>
  );
}
