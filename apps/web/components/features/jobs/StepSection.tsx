'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui';
import { TD } from '@/components/T';
import type { Msg, Tone } from '@/lib/sales-progress';

/**
 * One step of the job as a section that opens and closes. It is open while it is the step being worked on and closes by itself when the job moves on (the next one opens);
 * a person can still open any step to read it. The heading says the number, the name, how it stands and a one-line summary, so a finished step is understood without opening it.
 */
export function StepSection({ id, number, title, status, tone, chip, summary, open, forceOpen = false, children, bare = false, panel = false }: {
  id: string; number?: number; title: ReactNode; status: 'done' | 'current' | 'todo'; tone: Tone; chip?: Msg | null; summary?: Msg | null; open: boolean; forceOpen?: boolean; children: ReactNode; bare?: boolean;
  /** Shown as a tab panel (no heading, no folding): `open` says whether this tab is the selected one. The tab bar is drawn by the parent (see SalesPanel). */
  panel?: boolean;
}) {
  const [shown, setShown] = useState(open);
  // When the job moves on the default changes: follow it. A person's own choice stays until then.
  useEffect(() => { setShown(open); }, [open]);
  const isOpen = shown || forceOpen;
  if (panel) return open ? <div id={`${id}-body`} role="tabpanel" aria-labelledby={`${id}-tab`} className={bare ? 'jstep-panel jstep-body--bare' : 'jstep-panel'}>{children}</div> : null;
  return (
    <section className="jstep card" id={id} data-status={status} data-open={isOpen ? '' : undefined}>
      <h2 className="jstep-head">
        <button type="button" aria-expanded={isOpen} aria-controls={`${id}-body`} onClick={() => setShown(!isOpen)}>
          {(number != null || status === 'done') && <span className="jstep-no" data-status={status} aria-hidden>{status === 'done' ? <Icon name="check" size={16} /> : number}</span>}
          <span className="jstep-title"><b>{title}</b>{summary && <small dir="auto"><TD vars={summary.v}>{summary.t}</TD></small>}</span>
          {chip && <span className="jstep-chip" data-tone={tone}><TD vars={chip.v}>{chip.t}</TD></span>}
          <Icon name="chevronDown" size={18} />
        </button>
      </h2>
      <div id={`${id}-body`} className={bare ? 'jstep-body jstep-body--bare' : 'jstep-body'} hidden={!isOpen}>{children}</div>
    </section>
  );
}
