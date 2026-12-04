// Cost and margin visibility, one place for every tool (E4). In the app everything the person may see is shown. On WhatsApp the money keys are removed BEFORE the model
// sees the result, unless the Owner switched "prices on WhatsApp" on. (WhatsApp itself is Round 10.)
import { TOOLS, type ToolName } from './catalogue.ts';

export type Channel = 'app' | 'whatsapp';
export const hidesMoney = (channel: Channel, pricesOnWhatsapp: boolean): boolean => channel === 'whatsapp' && !pricesOnWhatsapp;

export function stripMoney(tool: ToolName, data: unknown, channel: Channel, pricesOnWhatsapp: boolean): unknown {
  if (!hidesMoney(channel, pricesOnWhatsapp) || !TOOLS[tool].money.length) return data;
  const gone = new Set(TOOLS[tool].money);
  const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk)
    : v && typeof v === 'object' && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).filter(([k]) => !gone.has(k)).map(([k, x]) => [k, walk(x)])) : v;
  return walk(data);
}
