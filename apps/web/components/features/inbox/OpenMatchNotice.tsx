'use client';
import { T } from '@/components/T';

/**
 * Decision 42's line for a reply the person writes themselves: "a recipient is a party with a sanctions match that nobody has cleared". It is a line of words, never a block and never an extra click; the
 * names are given only to someone who may see the RFQ. ONE component for both places a person writes their own reply: a mail (ComposeEditor) and a WhatsApp chat on an RFQ (WhatsAppChat, round 5.0).
 */
export function OpenMatchNotice({ names }: { names: string[] }) {
  if (!names.length) return null;
  return <span data-testid="notice-open-match"><T vars={{ names: names.join(', ') }}>{'A recipient is a party with a sanctions match that nobody has cleared: {names}.'}</T></span>;
}
