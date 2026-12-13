import { T } from '@/components/T';

/**
 * The MARSA mark: a rounded double-arch "m" with a teal dot under the first arch. The letter takes the text colour of where it sits (dark ink on light pages, white on the dark sidebar
 * and sign-in panel); the dot is always the brand teal. Drawn as a vector so it stays sharp at any size. Used wherever the product's own logo appears; a company's own logo for its quotes
 * is a different thing (Settings > Branding).
 */
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="249 144 344 306" aria-hidden focusable="false">
      <path d="M289 413V250a66 66 0 0 1 132 0v163M421 250a66 66 0 0 1 132 0v163" fill="none" stroke="currentColor" strokeWidth="48" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="355" cy="366" r="26" fill="#397A78" />
    </svg>
  );
}

const MARSA_WORDMARK = 'marsa';   // the product's name, not translated

/** The whole logo: the mark, the "marsa" wordmark and "SPOT" under it, exactly as the sidebar shows it. Every place that shows the product's name as a logo uses this one (owner, 13 Dec). */
export function BrandLogo({ className = 'brand-mark' }: { className?: string }) {
  return (
    <>
      <BrandMark className={className} />
      <span className="brand-name"><span className="marsa-wordmark">{MARSA_WORDMARK}</span><small><T>SPOT</T></small></span>
    </>
  );
}
