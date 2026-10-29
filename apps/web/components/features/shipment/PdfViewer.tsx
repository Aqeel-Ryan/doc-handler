'use client';
import { useEffect, useRef, useState } from 'react';
import { previewKind, previewProblem, type PreviewKind } from '@/lib/preview';

type BBox = { x0: number; y0: number; x1: number; y1: number };

/**
 * The document beside the values. PDFs are drawn with pdf.js, images are shown as images. When a preview cannot be shown the page says why in
 * plain words and offers "Open original": the area is never left empty.
 */
export function PdfViewer({ url, page, bbox, mime, filename }: { url: string; page: number; bbox: BBox | null; mime?: string | null; filename?: string | null }) {
  const kind: PreviewKind = previewKind(mime, filename);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [width, setWidth] = useState(0);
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
        const vp = p.getViewport({ scale: (width - 2) / base.width });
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
  }, [doc, page, width]);

  useEffect(() => {
    if (bbox && size && wrap.current) wrap.current.scrollTo({ top: Math.max(0, bbox.y0 * size.h - 160), behavior: 'smooth' });
  }, [bbox, size]);

  const open = <a className="button small" href={url} target="_blank" rel="noopener noreferrer">Open original</a>;
  if (problem) {
    return (
      <div className="pdf-wrap preview-problem" role="status">
        <p><b>No preview.</b> {problem}</p>
        <p className="small muted">{filename ?? 'The file'} is stored as uploaded. {open}</p>
      </div>
    );
  }
  const hl = bbox && size && (
    <div className="hl" style={{ left: bbox.x0 * size.w - 3, top: bbox.y0 * size.h - 3, width: (bbox.x1 - bbox.x0) * size.w + 6, height: (bbox.y1 - bbox.y0) * size.h + 6 }} />
  );
  if (kind === 'image') {
    return (
      <div className="pdf-wrap" ref={wrap}>
        <div className="pdf-page img-page" style={size ? { width: size.w, height: size.h } : undefined}>
          <img src={url} alt={filename ? `Scan: ${filename}` : 'The uploaded document'} style={{ display: 'block', width: '100%', height: 'auto' }}
            onLoad={(e) => setSize({ w: e.currentTarget.clientWidth, h: e.currentTarget.clientHeight })}
            onError={() => setProblem(previewProblem('image', '404', null))} />
          {hl}
        </div>
        <p className="small muted" style={{ margin: 8 }}>{open}</p>
      </div>
    );
  }
  return (
    <div className="pdf-wrap" ref={wrap}>
      {!doc && <p className="small muted" style={{ margin: 12 }} role="status">Loading the document…</p>}
      <div className="pdf-page" style={size ? { width: size.w, height: size.h } : undefined}>
        <canvas ref={canvas} />
        {hl}
      </div>
      {doc && <p className="small muted" style={{ margin: 8 }}>{open}</p>}
    </div>
  );
}
