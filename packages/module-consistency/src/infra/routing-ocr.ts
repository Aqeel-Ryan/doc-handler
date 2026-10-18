import type { LayoutDoc, OcrProvider } from '@marsa/kernel';

/**
 * Chooses the OcrProvider per document: a digital PDF keeps its exact text layer; an image, or a
 * PDF whose text layer is empty (a scan), goes to image OCR. Without an image provider configured
 * those still come back needsOcr=true and land in manual review, as before.
 */
export class RoutingOcr implements OcrProvider {
  readonly id: string;

  constructor(
    private readonly textLayer: OcrProvider,
    private readonly image: OcrProvider | null,
  ) {
    this.id = image ? `${textLayer.id}+${image.id}` : textLayer.id;
  }

  pageCount(bytes: Uint8Array, mimeType: string): Promise<number> {
    return this.textLayer.pageCount(bytes, mimeType);
  }

  async extract(bytes: Uint8Array, mimeType: string, opts: { languages: Array<'en' | 'ar'> }): Promise<LayoutDoc> {
    if (mimeType.startsWith('image/')) {
      return this.image ? this.image.extract(bytes, mimeType, opts) : this.textLayer.extract(bytes, mimeType, opts);
    }
    const layout = await this.textLayer.extract(bytes, mimeType, opts);
    if (!layout.needsOcr || !this.image || mimeType !== 'application/pdf') return layout;
    return this.image.extract(bytes, mimeType, opts);
  }
}
