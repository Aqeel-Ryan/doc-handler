import type { FileViewData, TransportViewData } from '@/lib/types';
import { uiText } from '@/lib/tr';
import type { Msg, Tone } from '@/lib/sales-progress';

/**
 * What the header says while Documentation holds the job: worked out from the documents received and what has been asked, the same way Sales' header is worked out from its
 * quotes. Returns null when there is nothing better to say than the stage name (the file is not open, or the person may not see it).
 */
export function documentationNow(f: FileViewData | null, stage: string): { label: Msg; tone: Tone } | null {
  if (!f || f.level !== 'full' || !f.signals) return null;
  const s = f.signals;
  if (stage !== 'file_opened' && stage !== 'documents') return null;
  const asked = f.chases.sent > 0 || f.messages.some((m) => m.kind === 'document_request' && m.status === 'sent');
  const draft = f.messages.some((m) => m.kind === 'document_request' && m.status === 'draft');
  if (!s.requiredKnown) return { label: { t: uiText('Check the documents') }, tone: 'need' };
  if (s.received >= s.total && s.total > 0 && s.toReview === 0 && s.problems.length === 0 && f.mismatches.length === 0) return { label: { t: uiText('Documents in order: hand the job on') }, tone: 'ok' };
  if (s.problems.length > 0) return { label: { t: uiText('{n} problem(s) to settle in the documents'), v: { n: s.problems.length } }, tone: 'need' };
  if (f.mismatches.length > 0) return { label: { t: uiText('The documents differ from the job ({n})'), v: { n: f.mismatches.length } }, tone: 'need' };
  if (s.toReview > 0) return { label: { t: uiText('Review the documents ({n} to review)'), v: { n: s.toReview } }, tone: 'need' };
  if (s.received === 0 && !asked) return { label: { t: draft ? uiText('Request for documents ready to send') : uiText('Ask the customer for the documents') }, tone: 'need' };
  return { label: { t: uiText('Waiting for documents ({received} of {total} received)'), v: { received: s.received, total: s.total } }, tone: 'wait' };
}

/** The same for Transport: what the delivery needs from the person now, or what is being waited for. Null while the order is not open yet. */
export function transportNow(t: TransportViewData | null, stage: string): { label: Msg; tone: Tone } | null {
  if (!t || !t.order) return null;
  const o = t.order;
  const asked = t.messages.filter((m) => m.kind === 'truck_request' && m.status === 'sent');
  const replied = asked.filter((m) => !!m.replied_at).length;
  const chosen = t.quotes.some((q) => q.selected);
  if (stage === 'planning' || stage === 'port_appointment' || stage === 'in_delivery' || stage === 'delivered' || stage === 'empty_return') {
    switch (o.status) {
      case 'planning': return { label: { t: o.delivery_address ? uiText('Ask the hauliers for prices') : uiText('Enter the delivery details') }, tone: 'need' };
      case 'haulier_requested': return { label: asked.length ? { t: uiText('Waiting for hauliers ({replied} of {asked} replied)'), v: { replied, asked: asked.length } } : { t: uiText('Truck requests ready to send') }, tone: asked.length ? 'wait' : 'need' };
      case 'compared': return { label: { t: chosen ? uiText('Book the truck') : uiText('Choose a haulier') }, tone: 'need' };
      case 'booked': return { label: { t: uiText('Truck booked: set the port appointment') }, tone: 'need' };
      case 'appointment': return { label: { t: uiText('Port appointment set: record when the truck leaves') }, tone: 'need' };
      case 'in_delivery': return { label: { t: uiText('Out for delivery: record the delivery') }, tone: 'wait' };
      case 'delivered': return { label: { t: uiText('Delivered: record the empty container return') }, tone: 'need' };
      case 'returned': return { label: { t: uiText('Empty container returned: hand the job on') }, tone: 'ok' };
    }
  }
  return null;
}
