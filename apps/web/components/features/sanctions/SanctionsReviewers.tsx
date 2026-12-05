'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Card, StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface ReviewerCandidate { id: string; displayName: string; role: string; sanctionsReviewer: boolean }

/** The Owner names who clears sanctions matches: coordinators only (and an Owner the Admin marked also a coordinator). Nobody else clears one: not the Owner by role, not a manager, not the Admin. */
export function SanctionsReviewers({ people }: { people: ReviewerCandidate[] }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const none = !people.some((p) => p.sanctionsReviewer);
  async function set(id: string, on: boolean) {
    setErr(null);
    const r = await apiFetch(`/sanctions/reviewers/${encodeURIComponent(id)}`, json('PATCH', { sanctionsReviewer: on })).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="sr-h" data-testid="sanctions-reviewers">
      <h2 id="sr-h"><T>Sanctions reviewers</T></h2>
      <p className="lead"><T>Only the people you name here can clear a possible sanctions match. Name coordinators; managers and the Admin never clear one.</T></p>
      {none && <p className="notice" role="status" data-testid="no-reviewer"><T>Nobody is named yet, so no match can be cleared. Name at least one coordinator.</T></p>}
      {people.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>There are no coordinators yet.</T></p> : (
        <ul className="people-list">
          {people.map((p) => (
            <li key={p.id}>
              <span><b dir="auto">{p.displayName}</b> {p.sanctionsReviewer && <StatusPill tone="ok" icon="check">{tr('Reviewer')}</StatusPill>}</span>
              <label className="switch-row" style={{ minBlockSize: 0 }}>
                <span className="switch"><input type="checkbox" role="switch" aria-label={tr('{name} is a sanctions reviewer', { name: p.displayName })} checked={p.sanctionsReviewer} onChange={(e) => void set(p.id, e.target.checked)} /><i /></span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}
