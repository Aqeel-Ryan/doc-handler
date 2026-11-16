'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { ChooseResult, DecisionsData } from './types';

/** How often the simulator looks for new cards, so a choice made on a decision page shows in the chat. */
export const POLL_MS = 3000;

/** The cards waiting for the signed-in person, kept fresh. */
export function useDecisions(initial: DecisionsData | null) {
  const [data, setData] = useState<DecisionsData | null>(initial);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await apiFetch('/decisions').catch(() => null);
    if (!r) return setErr('No connection. Trying again.');
    if (!r.ok) return setErr(await errorText(r));
    setErr(null);
    setData((await r.json()) as DecisionsData);
  }, []);

  useEffect(() => {
    if (!initial) void refresh();
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [initial, refresh]);

  const choose = useCallback(async (cardId: string, option: string, via: 'whatsapp_sim'): Promise<ChooseResult | null> => {
    setErr(null);
    const r = await apiFetch(`/decisions/cards/${cardId}/choose`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ option, via }),
    });
    if (!r.ok) {
      setErr(await errorText(r));
      return null;
    }
    const res = (await r.json()) as ChooseResult;
    await refresh();
    return res;
  }, [refresh]);

  return { data, err, refresh, choose };
}
