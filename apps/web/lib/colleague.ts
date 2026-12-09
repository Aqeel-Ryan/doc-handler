import { uiText } from './tr';

/** "Ask a colleague" (decision 48) and cargo fit (decision 49) as the API gives them. */
export type ColleagueTemplate = 'space_cutoff' | 'cargo_acceptance' | 'duty_estimate' | 'customer_account' | 'other';
export type ColleagueState = 'draft' | 'waiting' | 'replied' | 'answered' | 'closed';
export interface ColleagueQuestion {
  id: string; messageId: string; template: ColleagueTemplate; flagKind: string | null; to: string; state: ColleagueState; askedBy: string | null; askedAt: string; repliedAt: string | null;
  structured: 'yes_no' | 'figure' | null;
  answer: { text: string; yesNo: 'yes' | 'no' | null; figure: number | null; unit: string | null; by: string | null; at: string; fromMail: boolean } | null;
}
export interface ColleagueList { questions: ColleagueQuestion[]; templates: Array<{ key: ColleagueTemplate; structured: 'yes_no' | 'figure' | null }>; answerMax: number; noteMax: number }

/** The question templates, in the order they are offered. */
export const TEMPLATE_WORDS: Record<ColleagueTemplate, string> = {
  space_cutoff: uiText('Space and cut-off'), cargo_acceptance: uiText('Cargo acceptance'), duty_estimate: uiText('Duty estimate'), customer_account: uiText('Customer account status'), other: uiText('Another question'),
};
export const TEMPLATE_ORDER: ColleagueTemplate[] = ['space_cutoff', 'cargo_acceptance', 'duty_estimate', 'customer_account', 'other'];
export const STATE_WORDS: Record<ColleagueState, string> = {
  draft: uiText('Draft: not sent yet'), waiting: uiText('Waiting on a colleague'), replied: uiText('A colleague replied: enter the answer'), answered: uiText('Answered'), closed: uiText('Closed'),
};

export interface CargoFlagView {
  kind: 'long_piece' | 'heavy_piece' | 'not_stackable' | 'dangerous_goods' | 'temperature';
  what: 'length' | 'width' | 'height' | 'weight' | 'floor' | 'danger' | 'temperature';
  figure: { value: number | string; unit: string }; limit: { value: number; unit: string } | null; against: string | null;
  ref: { kind: 'box' | 'trailer' | 'forklift' | 'reefer'; box?: string } | null; limitKey: string | null; source: 'standard dimension' | 'assumption' | null; crosses: boolean;
  detail?: Record<string, unknown>; evidence: string;
}
/** A cargo fact the two readings of the mail (the model and the rules) did not agree on: never shown as a fact; the person keeps one reading or removes it (round 3.3). */
export type CargoFactKey = 'piece_size' | 'piece_weight' | 'stackable' | 'dangerous_goods' | 'temperature';
export interface CargoCheckView {
  key: CargoFactKey; why: 'differ' | 'model_only' | 'rules_only';
  readings: Array<{ source: 'model' | 'rules'; fact: { evidence: string }; line: { en: string[]; ar: string[] } }>;
}
export interface CargoFlagsData { /** A shared (LCL) lane with a temperature requirement: a plain note is shown, no advice. */ lclCold?: boolean; facts: Record<string, unknown>; flags: CargoFlagView[]; checks?: CargoCheckView[]; limits: Array<{ key: string; value: number; unit: string; source: string; note: string }> }
export const FACT_WORDS: Record<CargoFactKey, string> = {
  piece_size: uiText('Piece size'), piece_weight: uiText('Piece weight'), stackable: uiText('Stacking'), dangerous_goods: uiText('Dangerous goods'), temperature: uiText('Temperature'),
};
export const CHECK_WHY_WORDS: Record<CargoCheckView['why'], string> = {
  differ: uiText('The two readings of the mail differ'), model_only: uiText('Only one of the two readings of the mail found this'), rules_only: uiText('Only the rules read this; it was not confirmed by a second reading'),
};

type Tr = (text: string, vars?: Record<string, string | number | null | undefined>) => string;
/**
 * One flag as a plain fact: the figure the customer stated and the limit it crosses. Arithmetic only: no sentence here tells anyone what to do. Every sentence is a literal, so it has an Arabic entry.
 */
export function flagWords(f: CargoFlagView, tr: Tr): string {
  const v = f.figure.value, l = f.limit?.value ?? '', box = f.ref?.box ?? '';
  const trailer = f.ref?.kind === 'trailer';
  switch (f.what) {
    case 'length': return trailer ? tr('Longest piece {v} m; the inside length of a standard trailer is {l} m', { v, l }) : tr('Longest piece {v} m; the inside length of a {box} is {l} m', { v, l, box });
    case 'width': return trailer ? tr('Widest piece {v} m; the inside width of a standard trailer is {l} m', { v, l }) : tr('Widest piece {v} m; the door width of a {box} is {l} m', { v, l, box });
    case 'height': return trailer ? tr('Tallest piece {v} m; the inside height of a standard trailer is {l} m', { v, l }) : tr('Tallest piece {v} m; the door height of a {box} is {l} m', { v, l, box });
    case 'weight':
      if (f.ref?.kind === 'forklift') return tr('Heaviest piece {v} kg; a typical warehouse forklift lifts {l} kg', { v, l });
      return trailer ? tr('Heaviest piece {v} kg; the payload of a standard trailer is {l} kg', { v, l }) : tr('Heaviest piece {v} kg; the payload of a {box} is {l} kg', { v, l, box });
    case 'floor':
      if (!f.limit) return tr('The customer says the cargo cannot be stacked');
      return trailer ? tr('Cannot be stacked: {n|piece} take {v} m2 of floor in one layer; the floor of a standard trailer is {l} m2', { n: Number(f.detail?.pieces ?? 0), v, l }) : tr('Cannot be stacked: {n|piece} take {v} m2 of floor in one layer; the floor of a {box} is {l} m2', { n: Number(f.detail?.pieces ?? 0), v, l, box });
    case 'danger': return v ? tr('Dangerous goods: {v}', { v }) : tr('Dangerous goods are stated, with no UN number or class');
    case 'temperature': {
      const d = f.detail ?? {};
      if (f.figure.unit) return f.crosses ? tr('Temperature {v} °C; the set range of a reefer container is {min} to {max} °C', { v, min: String(d.reeferMin ?? ''), max: String(d.reeferMax ?? '') }) : tr('Temperature {v} °C', { v });
      return tr('Temperature: {v}', { v: d.mode === 'frozen' ? tr('frozen') : d.mode === 'chilled' ? tr('chilled') : tr('temperature controlled') });
    }
  }
}
export const KIND_WORDS: Record<CargoFlagView['kind'], string> = {
  long_piece: uiText('Piece size'), heavy_piece: uiText('Piece weight'), not_stackable: uiText('Stacking'), dangerous_goods: uiText('Dangerous goods'), temperature: uiText('Temperature'),
};
