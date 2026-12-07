'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { pickInto, shouldAsk, suggestKey, SUGGEST_WAIT_MS, typedPiece, visibleSuggestions, type Suggestion } from '@/lib/compose-keys';
import { useTr } from '@/components/T';

/**
 * A recipient box (To, Cc, Bcc) with address suggestions (decision 59). The box stays plain comma text; while a piece is typed, up to five matches are asked of GET /inbox/suggest?q= (people
 * the person may already see in MARSA: colleagues, customer contacts, freight partners; never ordinary mail, decision 35) a moment after the typing stops. Up and Down move, Enter or Tab picks,
 * Escape closes the list only, a click picks. The list never takes the focus (the box keeps it), so Tab order and the editor's Escape question are unchanged when no list is open.
 * Nothing typed or suggested is kept anywhere: the answer lives in this component until the next keystroke.
 */
export function AddressInput({ id, name, value, onChange, testId, invalid }: { id: string; name: string; value: string; onChange: (v: string) => void; testId: string; invalid?: boolean }) {
  const tr = useTr();
  const listId = useId();
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const close = () => { seq.current++; if (timer.current) clearTimeout(timer.current); setOpen(false); setItems([]); setActive(-1); };

  function typed(text: string) {
    onChange(text);
    if (timer.current) clearTimeout(timer.current);
    const mine = ++seq.current;
    const { piece } = typedPiece(text);
    if (!shouldAsk(piece)) { setOpen(false); setItems([]); setActive(-1); return; }
    timer.current = setTimeout(() => {
      void (async () => {
        const r = await apiFetch(`/inbox/suggest?q=${encodeURIComponent(piece)}`).catch(() => null);
        if (mine !== seq.current || !r || !r.ok) return;
        const list = visibleSuggestions(await r.json().catch(() => null), text);
        if (mine !== seq.current) return;
        setItems(list); setActive(-1); setOpen(list.length > 0 && document.activeElement === box.current);
      })();
    }, SUGGEST_WAIT_MS);
  }

  function pick(i: number) {
    const s = items[i];
    if (!s) return;
    close();
    onChange(pickInto(value, s.email));
    box.current?.focus();
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const m = suggestKey(e, { open, count: items.length, active });
    if (m.kind === 'none') return;
    e.preventDefault(); e.stopPropagation();
    if (m.kind === 'move') setActive(m.active);
    else if (m.kind === 'pick') pick(m.index);
    else close();
  };

  const shown = open && items.length > 0;
  const optId = (i: number) => `${listId}-o${i}`;
  return (
    <div style={{ position: 'relative' }}>
      <input ref={box} id={id} className="input" name={name} dir="ltr" autoComplete="off" value={value} data-testid={testId} aria-invalid={invalid || undefined}
        role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={shown ? listId : undefined} aria-activedescendant={shown && active >= 0 ? optId(active) : undefined}
        onChange={(e) => typed(e.target.value)} onKeyDown={onKeyDown} onBlur={close} />
      {shown && (
        <div id={listId} role="listbox" aria-label={tr('Suggested addresses')} data-testid={`${testId}-suggest`}
          style={{ position: 'absolute', insetInlineStart: 0, insetInlineEnd: 0, insetBlockStart: 'calc(100% + 2px)', zIndex: 30, display: 'grid', padding: 4, background: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--r-button)', boxShadow: '0 6px 18px rgba(0,0,0,.12)' }}>
          {items.map((s, i) => (
            <div key={s.email} id={optId(i)} role="option" aria-selected={i === active} data-testid="suggest-option" data-email={s.email}
              onMouseDown={(e) => { e.preventDefault(); pick(i); }} onMouseEnter={() => setActive(i)}
              style={{ display: 'grid', padding: '6px 8px', borderRadius: 'var(--r-button)', cursor: 'pointer', background: i === active ? 'var(--ground)' : undefined }}>
              {s.name && <b dir="auto">{s.name}</b>}
              <bdi dir="ltr" className="small muted">{s.email}</bdi>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
