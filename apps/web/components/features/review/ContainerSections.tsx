'use client';
import { useState } from 'react';
import type { GroupBlock, GroupDef } from './GroupTable';
import { T, useTr } from '@/components/T';

/**
 * Containers on a document, one card each: a bill of lading often lists several, and every container carries its own
 * packages, weight, measurement, goods and HS code. Values read from the document render through `renderRow` (the same
 * row as every other value: confirm, edit, skip, overwrite, page highlight). A value the reading did not find can be
 * added to a container; a container it missed can be added; one it invented can be removed. Nothing is saved until
 * the reviewer saves, like every other decision.
 */
export function ContainerSections({
  block, def, renderRow, valueOf, added, removed, onAddValue, onAddContainer, onRemove, onUndoRemove,
}: {
  block: GroupBlock;
  def: GroupDef;
  renderRow: (fieldIndex: number) => React.ReactNode;
  valueOf: (fieldIndex: number) => string | null;
  /** Values typed in this session for container fields that have no stored value yet, by container index. */
  added: Record<number, Record<string, string>>;
  /** Container indices marked for removal on save. */
  removed: Set<number>;
  onAddValue: (index: number, sub: string, value: string) => void;
  onAddContainer: (index: number, number: string) => void;
  onRemove: (index: number) => void;
  onUndoRemove: (index: number) => void;
}) {
  const tr = useTr();
  const subs = Object.keys(def.fields);
  const stored = block.rows.map((r) => r.index);
  const newOnes = Object.keys(added).map(Number).filter((i) => !stored.includes(i)).sort((a, b) => a - b);
  const all = [...stored, ...newOnes];
  const nextIndex = all.length ? Math.max(...all) + 1 : 0;
  const shown = all.filter((i) => !removed.has(i)).length;
  const [adding, setAdding] = useState<{ index: number; sub: string; draft: string } | null>(null);
  const [newNumber, setNewNumber] = useState<string | null>(null);

  const addValueForm = (index: number, sub: string) => (
    <form className="container-add-value" onSubmit={(e) => {
      e.preventDefault();
      if (adding?.draft.trim()) onAddValue(index, sub, adding.draft.trim());
      setAdding(null);
    }}>
      <label className="small">{def.fields[sub] ?? sub}
        <input autoFocus value={adding?.draft ?? ''} onChange={(e) => setAdding({ index, sub, draft: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Escape') setAdding(null); }} />
      </label>
      <button className="btn small primary"><T>Add</T></button>
      <button type="button" className="btn small" onClick={() => setAdding(null)}><T>Cancel</T></button>
    </form>
  );

  return (
    <div className="group-block containers">
      <div className="group-title">{def.label} · {shown}</div>
      {all.map((index, n) => {
        const row = block.rows.find((r) => r.index === index);
        const typed = added[index] ?? {};
        const keyCell = row?.cells[def.key];
        const number = (keyCell ? valueOf(keyCell.fieldIndex) : null) ?? typed[def.key] ?? null;
        const seal = row?.cells.seal ? valueOf(row.cells.seal.fieldIndex) : typed.seal ?? null;
        const missing = subs.filter((s) => !row?.cells[s] && typed[s] === undefined);
        const isRemoved = removed.has(index);
        return (
          <section key={index} className={`container-card ${isRemoved ? 'removed' : ''}`} aria-label={tr('{label} {v1} of {length}: {v3}', { label: def.label, v1: n + 1, length: all.length, v3: number ?? 'no number' })}>
            <header className="container-head">
              <span><b><T>Container</T> {n + 1} <T>of</T> {all.length}</b>{number ? <span className="mono"> · {number}</span> : null}{seal ? <span className="muted"> <T>· seal</T> {seal}</span> : null}{!row ? <span className="pill"><T>Added</T></span> : null}</span>
              {isRemoved
                ? <button type="button" className="btn small" onClick={() => onUndoRemove(index)}><T>Undo remove</T></button>
                : row && <button type="button" className="btn small" title={tr('The reading invented this container: remove all its values on save')} onClick={() => {
                  if (window.confirm(`Remove container ${number ?? n + 1} and all its values from this document?`)) onRemove(index);
                }}><T>Remove container</T></button>}
            </header>
            {isRemoved ? <p className="small muted container-note"><T>Will be removed when you save.</T></p> : (
              <>
                {subs.filter((s) => row?.cells[s]).map((s) => <div key={s}>{renderRow(row!.cells[s]!.fieldIndex)}</div>)}
                {subs.filter((s) => !row?.cells[s] && typed[s] !== undefined).map((s) => (
                  <div key={s} className="frow done"><div><div className="label">{def.fields[s] ?? s}</div><div className="value">{typed[s]}</div></div><div style={{ textAlign: 'end' }}><span className="pill ok"><T>Added</T></span></div></div>
                ))}
                {missing.length > 0 && (adding?.index === index ? addValueForm(index, adding.sub) : (
                  <div className="container-missing small">
                    <span className="muted"><T>Not read for this container:</T></span>
                    {missing.map((s) => <button key={s} type="button" className="btn small" onClick={() => setAdding({ index, sub: s, draft: '' })}>+ {def.fields[s] ?? s}</button>)}
                  </div>
                ))}
              </>
            )}
          </section>
        );
      })}
      {newNumber === null
        ? <div className="container-missing"><button type="button" className="btn small" onClick={() => setNewNumber('')}><T>+ Add a container the reading missed</T></button></div>
        : (
          <form className="container-add-value" onSubmit={(e) => {
            e.preventDefault();
            if (newNumber.trim()) onAddContainer(nextIndex, newNumber.trim());
            setNewNumber(null);
          }}>
            <label className="small">{def.fields[def.key] ?? def.key}
              <input autoFocus value={newNumber} placeholder={tr('e.g. MSKU1234565')} onChange={(e) => setNewNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setNewNumber(null); }} />
            </label>
            <button className="btn small primary"><T>Add container</T></button>
            <button type="button" className="btn small" onClick={() => setNewNumber(null)}><T>Cancel</T></button>
          </form>
        )}
    </div>
  );
}
