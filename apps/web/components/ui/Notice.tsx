'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Icon } from '@/components/ui/Icon';
import { T, useTr } from '@/components/T';

/**
 * Disclaimers as pop-ups (owner, 13 Dec 2026): the screens stay clean; the words appear at the moment they matter, once. `ask(id)` resolves true at once when this browser has accepted the notice
 * before, otherwise it opens the pop-up and resolves with the person's answer: Accept (remembered, never shown again here) or Cancel (nothing happens, and it is asked again next time).
 * The memory is the browser's own (localStorage): another browser or a cleared one is asked once more.
 */
export type NoticeId = 'mail-connect' | 'ai-read-text' | 'ai-read-image';
export const NOTICES_KEY = 'spot.accepted-notices';
const accepted = (): string[] => { try { const v = JSON.parse(localStorage.getItem(NOTICES_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const remember = (id: string): void => { try { localStorage.setItem(NOTICES_KEY, JSON.stringify([...new Set([...accepted(), id])])); } catch { /* storage blocked: it is asked again next time */ } };

export function useNotice(): { ask: (id: NoticeId) => Promise<boolean>; popup: ReactNode } {
  const [open, setOpen] = useState<NoticeId | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const ask = useCallback((id: NoticeId) => new Promise<boolean>((resolve) => {
    if (accepted().includes(id)) return resolve(true);
    resolver.current = resolve; setOpen(id);
  }), []);
  const done = (ok: boolean) => { if (ok && open) remember(open); setOpen(null); resolver.current?.(ok); resolver.current = null; };
  return { ask, popup: open ? <NoticeDialog id={open} onAccept={() => done(true)} onCancel={() => done(false)} /> : null };
}

function NoticeDialog({ id, onAccept, onCancel }: { id: NoticeId; onAccept: () => void; onCancel: () => void }) {
  return (
    <Dialog labelledBy="notice-h" onEscape={onCancel} testId={`notice-${id}`} className="notice-dialog">
      <div className="stack">
        {id === 'mail-connect' && (
          <>
            <h2 id="notice-h" style={{ margin: 0 }}><T>What Spot reads, keeps and shows</T></h2>
            <p className="lead" style={{ margin: 0 }}><T>Spot reads the mailboxes you connect, so a request in one of them becomes an RFQ. It sends only when a person presses send.</T></p>
            <dl className="notice-rows">
              <div><dt><T>Reads</T></dt><dd><T>New mail, and older mail from the last 7 days at first (you can change the days on the Mailboxes page). With AI reading on, text and attachments go to Anthropic’s Claude.</T></dd></div>
              <div><dt><T>Keeps</T></dt><dd><T>Sender, subject, time and what became of each mail, plus short supporting sentences on its RFQ. Customer mail text is not stored. Partner replies are kept in full.</T></dd></div>
              <div><dt><T>Common mailbox</T></dt><dd><T>Coordinators see its mail as it is. The Admin sees only that it exists and its status.</T></dd></div>
              <div><dt><T>Managing and sending</T></dt><dd><T>Connecting a personal mailbox lets MARSA mark, flag, archive and save drafts, and send the mail you write only when you press Send. Pause stops it all.</T></dd></div>
              <div><dt><T>Your mailbox</T></dt><dd><T>Only you. No colleague, the Owner, a manager or the Admin can see or open its mail.</T></dd></div>
            </dl>
          </>
        )}
        {id === 'ai-read-text' && (
          <>
            <h2 id="notice-h" style={{ margin: 0 }}><T>Reading with AI</T></h2>
            <p style={{ margin: 0 }}><T>Your text is read by an AI model (Anthropic’s Claude) to fill the form. It is not kept.</T></p>
          </>
        )}
        {id === 'ai-read-image' && (
          <>
            <h2 id="notice-h" style={{ margin: 0 }}><T>Reading with AI</T></h2>
            <p style={{ margin: 0 }}><T>Your picture is read on our own server first, with names blacked out where they can be found, then by an AI model (Anthropic’s Claude). It is not kept.</T></p>
          </>
        )}
        <div className="row-actions">
          <button type="button" className="button primary" onClick={onAccept} data-testid="notice-accept"><T>Accept</T></button>
          <button type="button" className="button" onClick={onCancel} data-testid="notice-cancel"><T>Cancel</T></button>
        </div>
      </div>
    </Dialog>
  );
}

/** A small ⓘ beside a heading: the note opens on a press and closes on the next press, Escape or a click elsewhere. For static notes that need no answer. */
export function InfoTip({ children, testId }: { children: ReactNode; testId?: string }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <span className="info-tip" ref={box}>
      <button type="button" className="info-tip-btn" aria-expanded={open} aria-label={tr('More information')} onClick={() => setOpen(!open)} data-testid={testId ? `${testId}-btn` : undefined}><Icon name="info" size={16} /></button>
      {open && <span className="info-tip-body" role="note" data-testid={testId}>{children}</span>}
    </span>
  );
}
