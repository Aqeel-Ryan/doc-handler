'use client';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_LAYOUT, parseFavorites, parseLayout, serializeLayout, type InboxLayout } from '@/lib/inbox';

/**
 * The inbox's LAYOUT preferences, kept in the browser (round 3.1, decision 59): pane widths, the folder pane shown or hidden, the reading pane's place, the density, shortcuts on or off, and the favorite
 * folders as tokens that hold no folder name (lib/inbox.ts favToken). This is the ONLY inbox file that touches the browser's storage, and it writes only these two keys, each through a parser that
 * keeps the known fields alone: no address, subject, body or folder name is ever written (decision 13). Unit tested in test/inbox.unit.test.ts.
 */
export const LAYOUT_KEY = 'marsa.inbox.layout.v1';
export const FAVORITES_KEY = 'marsa.inbox.favorites.v1';

const read = (k: string): string | null => { try { return window.localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { window.localStorage.setItem(k, v); } catch { /* private mode or full: the layout simply is not kept */ } };

export function useInboxLayout(): [InboxLayout, (p: Partial<InboxLayout>) => void] {
  const [layout, setLayout] = useState<InboxLayout>(DEFAULT_LAYOUT);
  useEffect(() => { setLayout(parseLayout(read(LAYOUT_KEY))); }, []);
  const update = useCallback((p: Partial<InboxLayout>) => {
    setLayout((cur) => { const next = parseLayout(JSON.stringify({ ...cur, ...p })); write(LAYOUT_KEY, serializeLayout(next)); return next; });
  }, []);
  return [layout, update];
}

/** Favorite folder tokens of each mailbox (by the mailbox's id in MARSA). `null` for a mailbox means "never changed": the defaults apply. */
export function useFavorites(): [Record<string, string[]>, (mailboxId: string, tokens: string[]) => void] {
  const [favs, setFavs] = useState<Record<string, string[]>>({});
  useEffect(() => { setFavs(parseFavorites(read(FAVORITES_KEY))); }, []);
  const set = useCallback((mailboxId: string, tokens: string[]) => {
    setFavs((cur) => { const next = parseFavorites(JSON.stringify({ ...cur, [mailboxId]: tokens })); write(FAVORITES_KEY, JSON.stringify(next)); return next; });
  }, []);
  return [favs, set];
}
