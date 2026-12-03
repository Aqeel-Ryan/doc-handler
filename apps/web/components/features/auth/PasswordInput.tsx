'use client';
import { useState } from 'react';
import { useTr } from '@/components/T';

export function PasswordInput({ name, label, autoComplete, placeholder, describedBy }: { name: string; label: string; autoComplete: string; placeholder?: string; describedBy?: string }) {
  const tr = useTr();
  const [show, setShow] = useState(false);
  return (
    <div className="field">
      <label className="field-label" htmlFor={name}>{label}</label>
      <div style={{ position: 'relative' }}>
        <input id={name} className="input" name={name} type={show ? 'text' : 'password'} autoComplete={autoComplete} placeholder={placeholder} required
          aria-describedby={describedBy} style={{ paddingInlineEnd: 84 }} />
        <button type="button" className="button field-toggle" onClick={() => setShow(!show)} aria-pressed={show}
          style={{ position: 'absolute', insetInlineEnd: 6, insetBlockStart: 0, minBlockSize: 44 }}>{show ? tr('Hide') : tr('Show')}</button>
      </div>
    </div>
  );
}
