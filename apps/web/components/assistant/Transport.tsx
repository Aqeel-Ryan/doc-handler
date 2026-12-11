export function Truck() {
  return (
    <svg width="72" height="45" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="7" y="8" width="32" height="21" rx="2" className="ship-c1" />
      <path d="M13 11v14m6-14v14m6-14v14m6-14v14" stroke="#172443" strokeOpacity=".35" />
      <path d="M39 14h10l8 9v7H39z" className="ship-bridge" />
      <path d="M43 17h5l5 6H43z" className="ship-c2" />
      <path d="M6 27h52v4H6z" className="ship-hull" />
      <circle cx="17" cy="31" r="5" fill="#172443" stroke="currentColor" strokeWidth="2" />
      <circle cx="48" cy="31" r="5" fill="#172443" stroke="currentColor" strokeWidth="2" />
      <path d="M2 38h15m6 0h13m6 0h19" stroke="currentColor" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Plane() {
  return (
    <svg width="72" height="45" viewBox="0 0 64 40" aria-hidden="true">
      <path d="m29 19-9-13h7l15 13z" className="ship-c2" />
      <path d="M12 25 5 13h6l9 8h29c5 0 10 2 11 5-2 3-6 4-11 4H20z" className="ship-bridge" />
      <path d="M20 27h37c-2 2-5 3-8 3H20z" className="ship-c1" />
      <path d="M32 26h12L28 37h-8z" className="ship-c2" />
      <path d="M48 23h5l4 3h-9z" fill="#233c69" />
      <path d="M24 24h2m3 0h2m3 0h2m3 0h2" stroke="#233c69" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M1 32h11m-8 4h9" stroke="currentColor" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
