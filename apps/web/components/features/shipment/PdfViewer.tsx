'use client';
import { useEffect, useRef, useState } from 'react';

type BBox = { x0: number; y0: number; x1: number; y1: number };

/** Renders one page with pdf.js and highlights the region a value was read from. */
export function PdfViewer({ url, page, bbox }: { url: string; page: number; bbox: BBox | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const hl = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        const d = await pdfjs.getDocument({ url, isEvalSupported: false }).promise;
        if (!cancelled) setDoc(d);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [url]);

  useEffect(() => {
    if (!doc || !canvas.current) return;
    let task: { cancel(): void } | null = null;
    (async () => {
      const p = await doc.getPage(Math.min(Math.max(page, 1), doc.numPages));
      const width = wrap.current?.clientWidth ?? 800;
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
      task = r;
      await r.promise.catch(() => {});
    })();
    return () => task?.cancel();
  }, [doc, page]);

  useEffect(() => {
    if (bbox && size && hl.current && wrap.current) {
      const top = bbox.y0 * size.h;
      wrap.current.scrollTo({ top: Math.max(0, top - 160), behavior: 'smooth' });
    }
  }, [bbox, size]);

  if (error) return <div className="notice">Could not render the document: {error}</div>;
  return (
    <div className="pdf-wrap" ref={wrap}>
      <div className="pdf-page" style={size ? { width: size.w, height: size.h } : undefined}>
        <canvas ref={canvas} />
        {bbox && size && (
          <div
            ref={hl}
            className="hl"
            style={{
              left: bbox.x0 * size.w - 3,
              top: bbox.y0 * size.h - 3,
              width: (bbox.x1 - bbox.x0) * size.w + 6,
              height: (bbox.y1 - bbox.y0) * size.h + 6,
            }}
          />
        )}
      </div>
    </div>
  );
}
