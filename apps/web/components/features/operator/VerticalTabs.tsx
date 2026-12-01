'use client';
import { useState, type ReactNode } from 'react';

/** Horizontal tab bar with one panel shown at a time. Panels are server-rendered and passed in. */
export function VerticalTabs({ tabs }: { tabs: Array<{ key: string; label: string; content: ReactNode }> }) {
  const [active, setActive] = useState(tabs[0]?.key);
  const cur = tabs.find((t) => t.key === active) ?? tabs[0];
  return (
    <div className="vtabs">
      <div className="vtabs-list" role="tablist" >
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" id={`vtab-${t.key}`} aria-selected={t.key === cur?.key} aria-controls={`vpanel-${t.key}`} data-testid={`vtab-${t.key}`} onClick={() => setActive(t.key)}>{t.label}</button>
        ))}
      </div>
      {cur && <div className="vtabs-panel" role="tabpanel" id={`vpanel-${cur.key}`} aria-labelledby={`vtab-${cur.key}`}>{cur.content}</div>}
    </div>
  );
}
