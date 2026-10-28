'use client';
import { useEffect, useState } from 'react';
import { greetingAt, msToNextBoundary } from '@/lib/greeting';

/**
 * "Good morning, Name" in the person's own local time. The server's version (their saved zone) is replaced as soon as
 * the page is live, and it changes by itself when the page stays open across 05:00, 12:00 or 17:00.
 * The elements are keyed on "live" so React swaps the text instead of keeping the server's when both render alike.
 */
export function Greeting({ name, serverZone }: { name?: string; serverZone: string }) {
  const [now, setNow] = useState<Date | null>(null);
  const [zone, setZone] = useState(serverZone);
  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || serverZone);
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => { const n = new Date(); setNow(n); timer = setTimeout(tick, msToNextBoundary(n)); };
    tick();
    return () => clearTimeout(timer);
  }, [serverZone]);
  const at = now ?? new Date();
  const live = now !== null;
  return (
    <>
      <div key={`d-${live}`} className="today-date" suppressHydrationWarning>{new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: zone }).format(at)}</div>
      <h1 key={`h-${live}`} suppressHydrationWarning>Good {greetingAt(at, zone)}{name ? `, ${name}` : ''}</h1>
    </>
  );
}
