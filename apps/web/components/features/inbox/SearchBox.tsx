'use client';
import { useState } from 'react';
import { NO_SEARCH_FILTERS, type SearchFilters } from '@/lib/inbox';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/**
 * The search (decision 59: as in Outlook): the box (Alt+Q puts the focus here, Enter searches, Esc leaves the search), and a filters panel: From, To, Subject, Has files, a date range, This folder or
 * All folders. It is the provider's own search: nothing about the mail is kept, and searching marks nothing read.
 */
export function SearchBox({ applied, appliedFilters, onSearch, onLeave }: {
  applied: string; appliedFilters: SearchFilters; onSearch: (q: string, f: SearchFilters) => void; onLeave: () => void;
}) {
  const tr = useTr();
  const [input, setInput] = useState(applied);
  const [f, setF] = useState<SearchFilters>(appliedFilters);
  const [open, setOpen] = useState(false);
  const set = <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) => setF((x) => ({ ...x, [k]: v }));
  const leave = () => { setInput(''); setF(NO_SEARCH_FILTERS); setOpen(false); onLeave(); };
  const active = !!applied || JSON.stringify(appliedFilters) !== JSON.stringify(NO_SEARCH_FILTERS);
  return (
    <form className="mail-search" role="search" onSubmit={(e) => { e.preventDefault(); onSearch(input.trim(), f); }}
      onKeyDown={(e) => { if (e.key === 'Escape' && (active || input || open)) { e.preventDefault(); e.stopPropagation(); leave(); } }}>
      <div className="search">
        <Icon name="search" />
        <input id="mail-search-input" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder={tr('Search this mailbox')} aria-label={tr('Search this mailbox')} maxLength={100} data-testid="mail-search" aria-keyshortcuts="Alt+Q" />
      </div>
      <button type="button" className="button small" aria-expanded={open} aria-controls="search-filters" onClick={() => setOpen((o) => !o)} data-testid="search-filters-toggle"><Icon name="filter" size={16} /><T>Search filters</T></button>
      {active && <button type="button" className="button small" onClick={leave} data-testid="search-clear"><T>Clear search</T></button>}
      {open && (
        <fieldset id="search-filters" className="search-filters" data-testid="search-filters">
          <legend className="visually-hidden"><T>Search filters</T></legend>
          <label className="field"><span><T>From</T></span><input value={f.from} onChange={(e) => set('from', e.target.value)} maxLength={100} dir="auto" data-testid="sf-from" /></label>
          <label className="field"><span><T>To</T></span><input value={f.to} onChange={(e) => set('to', e.target.value)} maxLength={100} dir="auto" data-testid="sf-to" /></label>
          <label className="field"><span><T>Subject</T></span><input value={f.subject} onChange={(e) => set('subject', e.target.value)} maxLength={100} dir="auto" data-testid="sf-subject" /></label>
          <label className="field"><span><T>Received after</T></span><input type="date" value={f.after} onChange={(e) => set('after', e.target.value)} data-testid="sf-after" /></label>
          <label className="field"><span><T>Received before</T></span><input type="date" value={f.before} onChange={(e) => set('before', e.target.value)} data-testid="sf-before" /></label>
          <label className="check-row"><input type="checkbox" checked={f.hasFiles} onChange={(e) => set('hasFiles', e.target.checked)} data-testid="sf-has-files" /><span><T>Has files</T></span></label>
          <div className="sf-scope" role="radiogroup" aria-label={tr('Where to look')}>
            <label className="check-row"><input type="radio" name="sf-scope" checked={f.scope === 'folder'} onChange={() => set('scope', 'folder')} data-testid="sf-scope-folder" /><span><T>This folder</T></span></label>
            <label className="check-row"><input type="radio" name="sf-scope" checked={f.scope === 'all'} onChange={() => set('scope', 'all')} data-testid="sf-scope-all" /><span><T>All folders</T></span></label>
          </div>
          <div className="row-wrap">
            <button type="submit" className="button primary small" data-testid="sf-apply"><Icon name="search" size={16} /><T>Search</T></button>
            <button type="button" className="button small" onClick={leave} data-testid="sf-clear"><T>Clear</T></button>
          </div>
        </fieldset>
      )}
    </form>
  );
}
