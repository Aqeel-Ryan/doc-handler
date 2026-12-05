import { uiText } from './tr';

export interface PartnerFigure { asked: number; replied: number; replyRatePct: number | null; medianHours: number | null }
export interface PersonReport {
  id: string | null; name: string; active: boolean; taken: number; handled: number;
  timeToQuote: { count: number; medianHours: number | null };
  win: { won: number; lost: number; decided: number; ratePct: number | null };
  lostReasons: Array<{ code: string; count: number }>;
  markup: { count: number; averagePct: number | null; belowMinimum: number };
  partnerResponse: PartnerFigure;
}
export interface Reports {
  range: { from: string; to: string; timezone: string }; hours: 'working'; people: PersonReport[]; total: PersonReport; partners: Array<PartnerFigure & { name: string }>;
  reasons: Array<{ code: string; en: string; ar: string }>;
}

/** One line for each measure: what is counted, written on the page in both languages. Numbers only; the product gives no advice on prices. */
export const DEFINITIONS: Array<{ key: string; text: string }> = [
  { key: 'range', text: uiText('Every figure is about the RFQs taken in during the range and assigned to the person today. A day is the company’s day, in its time zone.') },
  { key: 'taken', text: uiText('Taken in: the RFQs in the range. Handled: those that have had a quotation sent or have been closed (won, lost, expired or cancelled).') },
  { key: 'time', text: uiText('Time to quote: from the RFQ being taken in to the first quotation sent, in working hours (the company’s working days, hours and holidays). The median, and how many RFQs it covers.') },
  { key: 'win', text: uiText('Win rate: won divided by won plus lost, over the RFQs decided so far. Expired and cancelled RFQs are not decisions.') },
  { key: 'lost', text: uiText('Lost reasons: how many lost RFQs gave each reason.') },
  { key: 'markup', text: uiText('Markup: the average markup on cost of the quotations that were sent (each sent version counts once), how many that is, and how many were below the company’s minimum when they were made.') },
  { key: 'partner', text: uiText('Partner response: of the freight partners asked (the first request to a partner on an RFQ), how many answered at all, and the median working hours from the request to the first answer.') },
];
