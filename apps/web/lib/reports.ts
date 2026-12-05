import { uiText } from './tr';

export interface PartnerFigure { asked: number; replied: number; replyRatePct: number | null; medianHours: number | null; medianCalendarHours: number | null }
export interface PersonReport {
  id: string | null; name: string; active: boolean; handled: number;
  timeToQuote: { count: number; medianHours: number | null; medianCalendarHours: number | null };
  win: { won: number; lost: number; decided: number; expired: number; ratePct: number | null };
  lostReasons: Array<{ code: string; count: number }>;
  markup: { count: number; averagePct: number | null; belowMinimum: number };
  partnerResponse: PartnerFigure;
  sanctions: { cleared: number; confirmed: number };
}
export interface Reports {
  range: { from: string; to: string; timezone: string }; hours: 'working_and_calendar'; people: PersonReport[]; total: PersonReport; partners: Array<PartnerFigure & { name: string }>;
  sanctions: { opened: number; cleared: number; confirmed: number };
  reasons: Array<{ code: string; en: string; ar: string }>;
}

/** One line for each measure: what is counted, written on the page in both languages. Numbers only; the product gives no advice on prices. */
export const DEFINITIONS: Array<{ key: string; text: string }> = [
  { key: 'range', text: uiText('Every figure is about the RFQs taken in during the range. A day is the company’s day, in its time zone.') },
  { key: 'credit', text: uiText('Each act is credited to the person who did it: time to quote and markup to whoever sent the quotation; won, lost and expired to whoever held the RFQ when it closed; a request to a partner to whoever sent it.') },
  { key: 'handled', text: uiText('RFQs handled: each RFQ a person ever held counts once for that person, even if it was passed on later. The company row counts each RFQ once.') },
  { key: 'time', text: uiText('Time to quote: from the RFQ being taken in to the first quotation sent, as a median, in working hours (the company’s working days, hours and holidays) and in calendar hours (the clock), and how many RFQs it covers.') },
  { key: 'win', text: uiText('Win rate: won divided by won plus lost, over the RFQs decided so far. Expired and cancelled RFQs are not decisions.') },
  { key: 'lost', text: uiText('Lost reasons: how many lost RFQs gave each reason.') },
  { key: 'markup', text: uiText('Markup: the average markup on cost of the quotations that were sent (each sent version counts once), how many that is, and how many were below the company’s minimum when they were made.') },
  { key: 'partner', text: uiText('Partner response: of the freight partners asked (the first request to a partner on an RFQ), how many answered at all, and the median hours from the request to the first answer, in working hours and in calendar hours.') },
  { key: 'sanctions', text: uiText('Sanctions matches: how many were opened, cleared (not the same party) and confirmed in the range, by the day each happened. Counts only: no RFQ, party or list is shown. Each person’s cell shows the matches they cleared or confirmed.') },
];
