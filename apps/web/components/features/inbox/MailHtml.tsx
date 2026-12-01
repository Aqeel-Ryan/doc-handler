'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * A mail's HTML, shown as the sender formatted it but sealed: no scripts (sandbox), nothing loaded from the internet (CSP: only images that came inside the mail),
 * links open in a new tab. Blocking remote images also stops tracking pixels from telling the sender the mail was opened.
 */
export function MailHtml({ html, title }: { html: string; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(240);
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<style>html,body{margin:0;padding:0}body{font:16px/1.55 Figtree,system-ui,-apple-system,'Segoe UI',sans-serif;color:#16242C;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{color:#0B6B73}blockquote{margin:8px 0;padding-inline-start:12px;border-inline-start:3px solid #DDE2E0;color:#46555E}</style></head><body>${html}</body></html>`;
  const fit = () => {
    const d = ref.current?.contentDocument;
    if (!d || !d.documentElement || !d.body) return;
    const measure = () => { if (d.documentElement && d.body) setH(Math.max(120, Math.max(d.documentElement.scrollHeight, d.body.scrollHeight) + 8)); };
    measure();
    setTimeout(measure, 150); setTimeout(measure, 600);
    d.querySelectorAll('img').forEach((i) => i.addEventListener('load', measure));
  };
  // The frame can finish loading before React attaches onLoad (server-rendered page), so also measure on mount and again as fonts and images settle.
  useEffect(() => { fit(); const t = [setTimeout(fit, 100), setTimeout(fit, 500), setTimeout(fit, 1500)]; return () => t.forEach(clearTimeout); }, [html]);
  return <iframe ref={ref} title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} onLoad={fit} style={{ width: '100%', height: h, border: 0, display: 'block' }} />;
}
