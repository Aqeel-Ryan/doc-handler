'use client';
import { useEffect, useRef, useState } from 'react';
import { previewKind, previewProblem, type PreviewKind } from '@/lib/preview';
import { T, useTr } from '@/components/T';

type BBox = { x0: number; y0: number; x1: number; y1: number };
/** A box for every value read on the page: drawn faintly so a person sees what MARSA read and what it missed. A click picks that value. */
export interface PageBox { key: string; page: number; bbox: BBox; label: string }

/**
 * The document beside the values. PDFs are drawn with pdf.js, images are shown as images. When a preview cannot be shown the page says why in
 * plain words and offers "Open original": the area is never left empty. A bar at the bottom zooms (−, slider, +, Fit);
 * Ctrl/⌘ + scroll wheel zooms too. PDFs are redrawn at the new size so small print stays sharp.
 */
const ZMIN = 0.5, ZMAX = 3, ZSTEP = 0.1;
const clampZ = (z: number) => Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 10) / 10;
export function PdfViewer({ url, page, bbox, mime, filename, boxes, onPickBox }: { url: string; page: number; bbox: BBox | null; mime?: string | null; filename?: string | null; boxes?: PageBox[]; onPickBox?: (key: string) => void }) {
  const tr = useTr();
  const kind: PreviewKind = previewKind(mime, filename);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [ratio, setRatio] = useState<number | null>(null); // image height / width, from the file itself
  const [problem, setProblem] = useState<string | null>(kind === 'unsupported' ? previewProblem(kind, null, null, mime) : null);
  const current = useRef<{ cancel(): void; promise: Promise<unknown> } | null>(null);

  // The width the page is drawn at follows the box it sits in (a phone turned, a sidebar opened).
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  useEffect(() => {
    if (kind !== 'pdf') return;
    let cancelled = false;
    setDoc(null); setSize(null); setProblem(null);
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        const d = await pdfjs.getDocument({ url, isEvalSupported: false }).promise;
        if (!cancelled) setDoc(d);
      } catch (e) {
        const err = e as { name?: string; message?: string; status?: number };
        if (!cancelled) setProblem(previewProblem('pdf', err.status ? String(err.status) : err.name, err.message));
      }
    })();
    return () => { cancelled = true; };
  }, [url, kind]);

  useEffect(() => {
    if (!doc || !canvas.current || width < 50) return;
    let cancelled = false;
    (async () => {
      // One render at a time on a canvas: wait for the one before to stop (a second render on the same canvas draws nothing).
      const before = current.current;
      if (before) { before.cancel(); await before.promise.catch(() => {}); }
      if (cancelled) return;
      try {
        const p = await doc.getPage(Math.min(Math.max(page, 1), doc.numPages));
        if (cancelled) return;
        const base = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: ((width - 2) * zoom) / base.width });
        const c = canvas.current!;
        const ratio = window.devicePixelRatio || 1;
        c.width = vp.width * ratio;
        c.height = vp.height * ratio;
        c.style.width = `${vp.width}px`;
        c.style.height = `${vp.height}px`;
        setSize({ w: vp.width, h: vp.height });
        const r = p.render({ canvasContext: c.getContext('2d')!, viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
        current.current = r;
        await r.promise;
      } catch (e) {
        if ((e as { name?: string }).name !== 'RenderingCancelledException' && !cancelled) setProblem(previewProblem('pdf', (e as Error).name, (e as Error).message));
      }
    })();
    return () => { cancelled = true; current.current?.cancel(); };
  }, [doc, page, width, zoom]);

  // Images: drawn at the fitted width times the zoom.
  useEffect(() => {
    if (kind === 'image' && ratio && width >= 50) { const w = (width - 2) * zoom; setSize({ w, h: w * ratio }); }
  }, [kind, ratio, width, zoom]);

  // Ctrl/⌘ + wheel over the document zooms it (instead of the whole browser page).
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => clampZ(z + (e.deltaY < 0 ? ZSTEP : -ZSTEP)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [problem]);

  useEffect(() => {
    // Bring the highlighted value into view, across as well as down once zoomed in.
    if (bbox && size && wrap.current) {
      const el = wrap.current;
      el.scrollTo({ top: Math.max(0, bbox.y0 * size.h - 160), left: Math.max(0, ((bbox.x0 + bbox.x1) / 2) * size.w - el.clientWidth / 2), behavior: 'smooth' });
    }
  }, [bbox, size]);

  const open = <a className="button small" href={url} target="_blank" rel="noopener noreferrer"><T>Open original</T></a>;
  if (problem) {
    return (
      <div className="pdf-wrap preview-problem" role="status">
        <p><b><T>No preview.</T></b> {problem}</p>
        <p className="small muted">{filename ?? tr('The file')} <T>is stored as uploaded.</T> {open}</p>
      </div>
    );
  }
  const all = size && boxes?.filter((b) => b.page === page).map((b) => (
    <button key={b.key} type="button" className="hl-all" title={b.label} aria-label={tr('Show {label}', { label: b.label })} onClick={() => onPickBox?.(b.key)}
      style={{ left: b.bbox.x0 * size.w - 2, top: b.bbox.y0 * size.h - 2, width: (b.bbox.x1 - b.bbox.x0) * size.w + 4, height: (b.bbox.y1 - b.bbox.y0) * size.h + 4 }} />
  ));
  const hl = bbox && size && (
    <div className="hl" style={{ left: bbox.x0 * size.w - 3, top: bbox.y0 * size.h - 3, width: (bbox.x1 - bbox.x0) * size.w + 6, height: (bbox.y1 - bbox.y0) * size.h + 6 }} />
  );
  const pct = Math.round(zoom * 100);
  const bar = (
    <div className="zoom-bar" role="group" aria-label={tr('Zoom')}>
      <button type="button" className="icon-btn" aria-label={tr('Zoom out')} disabled={zoom <= ZMIN} onClick={() => setZoom((z) => clampZ(z - ZSTEP))}>−</button>
      <input type="range" min={ZMIN * 100} max={ZMAX * 100} step={ZSTEP * 100} value={pct} aria-label={tr('Zoom level')} aria-valuetext={`${pct}%`}
        onChange={(e) => setZoom(clampZ(Number(e.target.value) / 100))} />
      <button type="button" className="icon-btn" aria-label={tr('Zoom in')} disabled={zoom >= ZMAX} onClick={() => setZoom((z) => clampZ(z + ZSTEP))}>+</button>
      <span className="zoom-pct mono" aria-hidden>{pct}%</span>
      <button type="button" className="button small" disabled={zoom === 1} onClick={() => setZoom(1)} title={tr('Fit the page to the width')}><T>Fit</T></button>
      <span className="zoom-open">{open}</span>
    </div>
  );
  if (kind === 'image') {
    return (
      <div className="pdf-wrap">
        <div className="pdf-scroll" ref={wrap}>
          <div className="pdf-page img-page" style={size ? { width: size.w, height: size.h } : undefined}>
            <img src={url} alt={filename ? tr('Scan: {filename}', { filename }) : tr('The uploaded document')} style={{ display: 'block', width: '100%', height: 'auto' }}
              onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth) setRatio(i.naturalHeight / i.naturalWidth); }}
              onError={() => setProblem(previewProblem('image', '404', null))} />
            {all}
            {hl}
          </div>
        </div>
        {bar}
      </div>
    );
  }
  return (
    <div className="pdf-wrap">
      <div className="pdf-scroll" ref={wrap}>
        {!doc && <p className="small muted" style={{ margin: 12 }} role="status"><T>Loading the document…</T></p>}
        <div className="pdf-page" style={size ? { width: size.w, height: size.h } : undefined}>
          <canvas ref={canvas} />
          {all}
          {hl}
        </div>
      </div>
      {doc && bar}
    </div>
  );
}
