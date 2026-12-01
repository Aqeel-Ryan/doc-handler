'use client';
import { useId, useState } from 'react';
import { dedupe, isEmail, splitAddresses } from '@/lib/addresses';
import { Icon } from '@/components/ui';
import { useTr } from '@/components/T';

/** Addresses as chips. Typing a comma, semicolon or Enter (or leaving the field) adds them; a bad address stays in the box with a note. */
export function AddressChips({ label, value, onChange, required }: { label: string; value: string[]; onChange: (v: string[]) => void; required?: boolean }) {
  const tr = useTr();
  const id = useId();
  const [text, setText] = useState('');
  const [bad, setBad] = useState<string | null>(null);

  function commit(raw: string) {
    const parts = splitAddresses(raw);
    if (!parts.length) { setText(''); setBad(null); return; }
    const good = parts.filter(isEmail);
    const wrong = parts.filter((p) => !isEmail(p));
    if (good.length) onChange(dedupe([...value, ...good]));
    setText(wrong.join(', '));
    setBad(wrong.length ? `${wrong.join(', ')} ${wrong.length === 1 ? 'is' : 'are'} not ${wrong.length === 1 ? 'an email address' : 'email addresses'}.` : null);
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}{required ? '' : tr(' (optional)')}</label>
      <div className={`chip-box ${bad ? 'bad' : ''}`}>
        {value.map((a) => (
          <span key={a} className="chip addr-chip">{a}
            <button type="button" aria-label={tr('Remove {a}', { a })} onClick={() => onChange(value.filter((x) => x !== a))}><Icon name="x" size={14} /></button>
          </span>
        ))}
        <input
          id={id} value={text} autoComplete="off" spellCheck={false} aria-invalid={!!bad} aria-describedby={bad ? `${id}-err` : undefined}
          onChange={(e) => { const v = e.target.value; if (/[,;]$/.test(v)) commit(v); else { setText(v); setBad(null); } }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(text); }
            else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => commit(text)}
          onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[,;\n]/.test(t)) { e.preventDefault(); commit(`${text}${t}`); } }}
        />
      </div>
      {bad && <span id={`${id}-err`} className="form-error" role="alert">{bad}</span>}
    </div>
  );
}
