/**
 * A small container ship on a wave: an original drawing, plain SVG, no animation library. It is still by default; the CSS classes on the wrapper (`ship-bob`, `ship-sail`) move it, and only when the
 * person has not asked the system for reduced motion (assistant.css rules in globals.css). Colours come from the product's tokens so it follows light and dark.
 */
export function Ship({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={`ship ${className}`} width={size} height={size * 0.62} viewBox="0 0 64 40" role="img" aria-hidden="true" focusable="false" data-testid="ship">
      <g className="ship-body">
        {/* containers */}
        <rect x="16" y="9" width="8" height="6" rx="1" className="ship-c1" />
        <rect x="25" y="9" width="8" height="6" rx="1" className="ship-c2" />
        <rect x="34" y="9" width="8" height="6" rx="1" className="ship-c3" />
        <rect x="20" y="3" width="8" height="6" rx="1" className="ship-c3" />
        <rect x="29" y="3" width="8" height="6" rx="1" className="ship-c1" />
        {/* bridge */}
        <rect x="45" y="5" width="8" height="10" rx="1" className="ship-bridge" />
        <rect x="47" y="7" width="4" height="2" rx=".5" className="ship-window" />
        {/* hull */}
        <path d="M8 16h48l-5 11H14z" className="ship-hull" />
      </g>
      <path className="ship-wave" d="M0 30c5 0 5 3 10 3s5-3 10-3 5 3 10 3 5-3 10-3 5 3 10 3 5-3 10-3 4 2 4 2v8H0z" />
    </svg>
  );
}
