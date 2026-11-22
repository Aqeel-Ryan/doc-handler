'use client';
import { useEffect, useState } from 'react';
import { fmtWeekdayDate } from '@/lib/format';
import { greetingAt, msToNextBoundary } from '@/lib/greeting';
import { T } from '@/components/T';

/**
 * "Good morning, Name" in the person's own local time. The server's version (their saved zone) is replaced as soon as
 * the page is live, and it changes by itself when the page stays open across 05:00, 12:00 or 17:00.
 * The elements are keyed on "live" so React swaps the text instead of keeping the server's when both render alike.
 */
export function Greeting({ name, serverZone, serverNow }: { name?: string; serverZone: string; serverNow: string }) {
  const [now, setNow] = useState<Date | null>(null);
  const [zone, setZone] = useState(serverZone);
  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || serverZone);
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => { const n = new Date(); setNow(n); timer = setTimeout(tick, msToNextBoundary(n)); };
    tick();
    return () => clearTimeout(timer);
  }, [serverZone]);
  // Until the page is live, show the moment the server rendered: server and browser then print the same text.
  const at = now ?? new Date(serverNow);
  const live = now !== null;
  return (
    <>
      <div key={`d-${live}`} className="today-date" suppressHydrationWarning>{fmtWeekdayDate(at, zone)}</div>
      <h1 key={`h-${live}`} suppressHydrationWarning><T>Good</T> {greetingAt(at, zone)}{name ? `, ${name}` : ''}</h1>
    </>
  );
}
