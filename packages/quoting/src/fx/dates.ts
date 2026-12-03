/** The date at `now` in the company's own time zone (YYYY-MM-DD): a quote valid until today is still valid today. */
export function todayIn(now: Date, zone: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); } catch { return now.toISOString().slice(0, 10); }
}
