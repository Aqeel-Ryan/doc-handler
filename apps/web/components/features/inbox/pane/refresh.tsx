'use client';
import { useRouter as useNextRouter } from 'next/navigation';
import { createContext, useContext, useMemo } from 'react';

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
