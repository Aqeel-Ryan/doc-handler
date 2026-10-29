'use client';
export interface GroupCell { fieldIndex: number; value: string | null; state: 'todo' | 'done' | 'skipped' | 'plain' | 'wrong' }
export interface GroupDef { label: string; key: string; fields: Record<string, string> }
export interface GroupBlock { group: string; rows: Array<{ index: number; cells: Record<string, GroupCell> }>; cols: string[] }

/** A repeating group (lines, legs, containers) as a compact table. A cell is one value: select it to confirm, correct, skip or mark it wrong. */
export function GroupTable({ block, def, active, onSelect }: { block: GroupBlock; def: GroupDef; active: number; onSelect: (fieldIndex: number) => void }) {
  return (
    <div className="group-table-wrap">
      <div className="group-title">{def.label} · {block.rows.length}</div>
      <div className="group-scroll">
        <table className="group-table">
          <thead><tr><th scope="col" className="n">#</th>{block.cols.map((c) => <th key={c} scope="col">{def.fields[c] ?? c}</th>)}</tr></thead>
          <tbody>
            {block.rows.map((r, n) => (
              <tr key={r.index}>
                <th scope="row" className="n">{n + 1}</th>
                {block.cols.map((c) => {
                  const cell = r.cells[c];
                  if (!cell) return <td key={c} />;
                  return (
                    <td key={c}>
                      <button type="button" tabIndex={-1} className={`gcell ${cell.state} ${cell.fieldIndex === active ? 'active' : ''}`} onClick={() => onSelect(cell.fieldIndex)}
                        aria-label={`${def.fields[c] ?? c}, ${def.label.toLowerCase()} ${n + 1}: ${cell.value ?? 'empty'}${cell.state === 'todo' ? ', to confirm' : ''}`}>
                        {cell.value ?? ''}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
