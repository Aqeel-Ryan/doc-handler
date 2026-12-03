import Link from 'next/link';

/** A reason as the API wrote it: the sentence in the reader's language (`text`) and, when part of it is a link, where it goes and which words are the link. */
export interface ReasonShown { text: string; link?: { href: string; label: string } }

/** The sentence, with the link words (the "Exchange rates page" of the no-rate reason) as a real link. The sentence itself is the API's: nothing is worded here. */
export function ReasonText({ r }: { r: ReasonShown }) {
  const k = r.link ? r.text.indexOf(r.link.label) : -1;
  if (!r.link || k < 0) return <>{r.text}</>;
  return <>{r.text.slice(0, k)}<Link href={r.link.href} data-testid="reason-link">{r.link.label}</Link>{r.text.slice(k + r.link.label.length)}</>;
}
