import { uiText } from './tr';

/** The destination tariff as the API sends it (GET /tariff). No React here, so it can be tested. Every English text goes through uiText(). */
export interface TariffRow {
  id: string; locode: string; placeName: string | null; mode: string; equipmentKey: string | null; label: string; amount: number; currency: string; basis: string;
  validFrom: string; validTo: string | null; note: string | null; createdBy: string; active: boolean;
}
export const BASIS_WORDS: Record<string, string> = {
  per_container: uiText('per container'), per_cbm: uiText('per cbm'), per_kg: uiText('per kg'), per_truck: uiText('per truck'),
  per_pallet: uiText('per pallet'), per_shipment: uiText('per shipment'), per_bl: uiText('per B/L'), per_awb: uiText('per AWB'),
};
export const BASES = Object.keys(BASIS_WORDS);
export const SIZES = ['20GP', '40GP', '40HC'] as const;
