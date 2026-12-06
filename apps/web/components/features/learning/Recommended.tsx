'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { apiFetch, json } from '@/lib/client';
import { Card, Icon } from '@/components/ui';
import { T } from '@/components/T';
import type { SuggestionItem } from '@/lib/learning';

/**
 * RECOMMENDED FROM EARLIER REVIEWS (decision 46). Values the server already filled in, each marked with a TEXT mark (and an icon and a dashed outline: never colour alone) saying how many earlier reviews it comes from,
 * each with an Edit button. There is no confirm click per field: the screen's own button ("Looks right", "Make the quotation draft") accepts what is shown. The count says how many are recommended.
 * Editing is the person's own answer (a correction of what was learned): `onEdit` hands that field to the person, and the server then skips the recommendation for it.
 */
const LABEL: Record<string, ReactNode> = {
  origin: <T>From</T>, dest: <T>To</T>, customer_name: <T>Customer name</T>, customer_pick: <T>Customer</T>, goods: <T>Goods</T>, container_type: <T>Container type</T>,
};
const labelOf = (i: SuggestionItem): ReactNode => (i.kind === 'place' ? LABEL[i.side ?? 'origin'] : i.kind === 'customer_name' ? LABEL.customer_name : i.kind === 'customer_pick' ? LABEL.customer_pick : LABEL[i.field] ?? i.field);

export function RecommendedList({ rfqId, items, canEdit, edited, onEdit, editHref }: { /** the RFQ: the list tells the server which fields it drew */ rfqId: string; items: SuggestionItem[]; canEdit: boolean; edited: ReadonlySet<string>; onEdit: (i: SuggestionItem) => void; editHref?: (i: SuggestionItem) => string | null }) {
  const shown = items.filter((i) => !edited.has(i.target));
  const n = shown.filter((i) => i.recommended).length;
  // Once drawn, the screen says which fields it displayed: that is how the server knows this person SAW them (a request for the list alone records nothing). Only then can the button accept them.
  const [recorded, setRecorded] = useState(false);
  const key = items.map((i) => i.target).join('|');
  useEffect(() => {
    if (!items.length || !canEdit) return;
    let live = true;
    void apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/suggestions/shown`, json('POST', { targets: items.map((i) => i.target) })).then((r) => { if (live && r.ok) setRecorded(true); }).catch(() => undefined);
    return () => { live = false; };
  }, [key, rfqId, canEdit]);
  if (!shown.length) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby="recommended-h" data-testid="recommended" data-shown-recorded={recorded ? 'true' : 'false'}>
      <h2 id="recommended-h"><T>Recommended from earlier reviews</T></h2>
      {n > 0 && (
        <p className="status-line" data-testid="recommended-count" role="status"><Icon name="info" size={18} />{n === 1 ? <T>1 field is recommended from earlier reviews</T> : <T vars={{ n }}>{'{n} fields are recommended from earlier reviews'}</T>}</p>
      )}
      <p className="muted small" style={{ margin: 0 }}><T>The button below accepts what is shown here. Press Edit to answer a field yourself.</T></p>
      <ul className="recommended-list">
        {shown.map((i) => {
          const href = editHref?.(i) ?? null;
          return (
            <li key={i.target} className={i.recommended ? 'recommended-field' : 'recommended-field trusted'} data-testid="recommended-item" data-target={i.target} data-kind={i.kind}>
              <span className="chip recommended-mark" data-testid="recommended-mark">
                <Icon name="info" size={16} />
                {i.recommended ? <T vars={{ n: i.from }}>{'Recommended, from {n} earlier reviews'}</T> : <T vars={{ n: i.from }}>{'From {n} earlier reviews'}</T>}
              </span>
              <span className="recommended-label">{labelOf(i)}</span>
              <b className="recommended-value" dir="auto" data-testid="recommended-value">{i.display}</b>
              {canEdit && (href
                ? <a className="button small" href={href} data-testid="recommended-edit"><T>Edit</T></a>
                : <button type="button" className="button small" data-testid="recommended-edit" onClick={() => onEdit(i)}><T>Edit</T></button>)}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
