/** A path only on this site; anything else becomes the fallback (no open redirects through ?next=). */
export function safeFrom(from: string | null | undefined, fallback = '/rfqs'): string {
  return from && /^\/(?!\/)[\w\-./?=&%#,]*$/.test(from) ? from : fallback;
}
