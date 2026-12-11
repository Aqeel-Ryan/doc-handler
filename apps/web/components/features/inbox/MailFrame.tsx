'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { frameDoc } from '@/lib/inbox';
import { T } from '@/components/T';

/**
 * One message body, in a sandboxed frame. The HTML was sanitised by the server already; this is the second wall: `sandbox` without allow-scripts (nothing in the mail can run), no
 * allow-top-navigation and no forms; allow-same-origin is there only so THIS page can measure the frame and read link targets (no script can run inside it to use that), and
 * allow-popups lets a link open in a new tab (the server already wrote target=_blank and rel="noreferrer noopener"). The frame's own policy loads nothing but pictures that came in the mail.
 * `onShown` is called when the body has actually been drawn: the only moment the inbox may mark the message read (decision 31).
 */
export function MailFrame({ html, text, imagesShown, title, onShown }: { html: string | null; text: string; imagesShown: boolean; title: string; onShown: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const [target, setTarget] = useState<string | null>(null);
  const doc = useMemo(() => frameDoc({ html, text }, { imagesShown }), [html, text, imagesShown]);
  const shown = useRef(onShown);
  shown.current = onShown;
  const cleanup = useRef<() => void>(() => undefined);
  useEffect(() => () => cleanup.current(), []);

  function loaded() {
    cleanup.current();
    const d = ref.current?.contentDocument;
    if (!d?.documentElement) return;
    // The root's scroll height includes the iframe viewport. Measure the content so it
    // can also shrink when a new mail opens or when a wider pane reflows the text.
    const measure = () => setHeight(Math.max(60, Math.ceil(d.body.getBoundingClientRect().height)));
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(d.body);
    // a link shows where it REALLY goes (its address), on hover and on keyboard focus
    for (const a of Array.from(d.querySelectorAll('a[href]'))) if (!a.getAttribute('title')) a.setAttribute('title', a.getAttribute('href') ?? '');
    const over = (e: Event) => { const a = (e.target as Element | null)?.closest?.('a[href]'); setTarget(a ? a.getAttribute('href') : null); };
    d.addEventListener('mouseover', over); d.addEventListener('focusin', over); d.addEventListener('mouseout', () => setTarget(null)); d.addEventListener('focusout', () => setTarget(null));
    cleanup.current = () => { ro?.disconnect(); };
    shown.current();
  }

  return (
    <div className="mail-body">
      <iframe
        ref={ref} title={title} srcDoc={doc} onLoad={loaded} style={{ blockSize: height }} data-testid="mail-frame"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" loading="eager"
      />
      <p className="link-target small muted" data-testid="link-target" aria-live="off">{target ? <><T>Link goes to:</T> <bdi dir="ltr">{target}</bdi></> : null}</p>
    </div>
  );
}
