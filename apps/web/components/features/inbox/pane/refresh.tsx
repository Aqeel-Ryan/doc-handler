'use client';
import { useRouter as useNextRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * The step pane reads the RFQ in the browser, so a step's `router.refresh()` (which re-reads a page's server data) does not reach it. The step components take their router from here: outside the pane it is
 * Next's own router, unchanged; inside the pane its refresh also tells the pane to read the RFQ again (the same server routes, nothing else). Nothing here navigates.
 */
const PaneReload = createContext<(() => void) | null>(null);

export function PaneReloadProvider({ reload, children }: { reload: () => void; children: React.ReactNode }) {
  return <PaneReload.Provider value={reload}>{children}</PaneReload.Provider>;
}

export function useRouter(): ReturnType<typeof useNextRouter> {
  const router = useNextRouter();
  const reload = useContext(PaneReload);
  return useMemo(() => (reload ? { ...router, refresh: () => { reload(); router.refresh(); } } : router), [router, reload]);
}

/**
 * The answer to an act the person just took (a reply pasted: "The reply was read and a price was found.") must stay on screen. After the act the pane reads the RFQ again and, when the work moved, follows it
 * to its next step (pasting the first price moves "Ask the partners" to "Compare prices"): the step's components are drawn anew there and their own state is gone. A message kept with `usePaneMessage` lives
 * in the pane (StepPane, one per RFQ), not in the component, so the same form on the next step shows it still. Outside the pane it is the component's own state, as before.
 */
type Messages = { get: (key: string) => unknown; set: (key: string, v: unknown) => void };
const PaneMessages = createContext<Messages | null>(null);

export function PaneMessagesProvider({ value, children }: { value: Messages; children: React.ReactNode }) {
  return <PaneMessages.Provider value={value}>{children}</PaneMessages.Provider>;
}

/** The pane's message store: one per StepPane (so per RFQ). `clear` forgets every message (the person opened another step themselves). */
export function usePaneMessageStore(): { value: Messages; clear: () => void } {
  const [store, setStore] = useState<Record<string, unknown>>({});
  const set = useCallback((key: string, v: unknown) => setStore((s) => ({ ...s, [key]: v })), []);
  const clear = useCallback(() => setStore({}), []);
  const value = useMemo<Messages>(() => ({ get: (key) => store[key], set }), [store, set]);
  return { value, clear };
}

export function usePaneMessage<T>(key: string): [T | null, (v: T | null) => void] {
  const pane = useContext(PaneMessages);
  const [own, setOwn] = useState<T | null>(null);
  const paneSet = pane?.set;
  const setPane = useCallback((v: T | null) => paneSet?.(key, v), [paneSet, key]);
  if (!pane) return [own, setOwn];
  return [(pane.get(key) as T | undefined) ?? null, setPane];
}
