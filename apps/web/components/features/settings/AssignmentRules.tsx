'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { MODES, MODE_META } from '@/lib/rfq';
import type { AssignmentProposal, AssignmentRule } from '@/lib/types';
import { uiText } from '@/lib/tr';
import { Card, Icon } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';

const CARGO_TYPES = [
  { value: 'dangerous_goods', label: uiText('Dangerous goods') },   // the server takes dangerous_goods, reefer and out_of_gauge; "Any cargo" covers the rest
  { value: 'reefer', label: uiText('Reefer') }, { value: 'out_of_gauge', label: uiText('Out of gauge') },
];
type Row = { mode: string; originCountry: string; destCountry: string; cargoType: string; assigneeId: string; enabled: boolean };
const toRow = (r: AssignmentRule): Row => ({ mode: r.mode ?? '', originCountry: r.originCountry ?? '', destCountry: r.destCountry ?? '', cargoType: r.cargoType ?? '', assigneeId: r.assigneeId, enabled: r.enabled });

/**
 * Assignment rules, Owner only: first match wins, in this order. A row that names nothing matches every RFQ.
 * "Proposed from your team's claims" (LEARNING.md 3.10, R7, round 3.5): what the server proposes from who claimed which kind of RFQ. "Add to the rules" only adds a row here: nothing changes until the Owner presses
 * "Save the rules". A proposal is never applied by itself.
 */
export function AssignmentRules({ rules, people, proposals = [] }: { rules: AssignmentRule[]; people: Array<{ id: string; name: string }>; proposals?: AssignmentProposal[] }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(rules.map(toRow));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const j = i + d; if (j < 0 || j >= rs.length) return rs; const n = [...rs]; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const bad = (c: string) => c.trim() !== '' && !/^[A-Za-z]{2}$/.test(c.trim());
  const keyOf = (p: { mode: string; originCountry: string; destCountry: string }) => `${p.mode}|${p.originCountry.trim().toUpperCase()}|${p.destCountry.trim().toUpperCase()}`;
  // a proposal already in the list (added, or a rule of the same kind) is not offered again
  const open = proposals.filter((p) => !rows.some((r) => keyOf(r) === keyOf(p)));
  const addProposal = (p: AssignmentProposal) => { setMsg(null); setRows((rs) => [...rs, { mode: p.mode, originCountry: p.originCountry, destCountry: p.destCountry, cargoType: '', assigneeId: p.assigneeId, enabled: true }]); };

  async function save() {
    if (rows.some((r) => !r.assigneeId)) return setMsg({ ok: false, text: tr('Choose who each rule assigns to.') });
    if (rows.some((r) => bad(r.originCountry) || bad(r.destCountry))) return setMsg({ ok: false, text: tr('A country is two letters, for example QA.') });
    setBusy(true); setMsg(null);
    const body = rows.map((r) => ({
      mode: r.mode || undefined, originCountry: r.originCountry.trim().toUpperCase() || undefined, destCountry: r.destCountry.trim().toUpperCase() || undefined,
      cargoType: r.cargoType || undefined, assigneeId: r.assigneeId, enabled: r.enabled,
    }));
    const r = await apiFetch('/settings/assignment-rules', json('PUT', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }

  return (
    <Card as="section" className="section-card" aria-labelledby="s-rules" data-testid="assignment-rules">
      <h2 id="s-rules"><T>Assignment rules</T></h2>
      <p className="lead"><T>When nobody is named in the mail, the first rule that fits gives the RFQ to a coordinator. A customer's account owner comes before these. No rule fits: the RFQ stays unassigned.</T></p>
      {rows.length === 0 && <p className="muted" style={{ margin: 0 }}><T>No rules yet.</T></p>}
      <ol className="rule-list">
        {rows.map((r, i) => (
          <li key={i} className="rule-row" data-testid="rule-row">
            <span className="rule-n">{i + 1}</span>
            <label className="field"><span><T>Mode</T></span>
              <select className="input" name={`ruleMode${i}`} value={r.mode} onChange={(e) => set(i, { mode: e.target.value })}>
                <option value="">{tr('Any mode')}</option>{MODES.map((m) => <option key={m} value={m}>{trd(MODE_META[m].label)}</option>)}
              </select></label>
            <label className="field"><span><T>From country</T></span><input className="input" name={`ruleOrigin${i}`} dir="ltr" maxLength={2} placeholder={tr('Any')} value={r.originCountry} onChange={(e) => set(i, { originCountry: e.target.value })} /></label>
            <label className="field"><span><T>To country</T></span><input className="input" name={`ruleDest${i}`} dir="ltr" maxLength={2} placeholder={tr('Any')} value={r.destCountry} onChange={(e) => set(i, { destCountry: e.target.value })} /></label>
            <label className="field"><span><T>Cargo type</T></span>
              <select className="input" name={`ruleCargo${i}`} value={r.cargoType} onChange={(e) => set(i, { cargoType: e.target.value })}>
                <option value="">{tr('Any cargo')}</option>{CARGO_TYPES.map((c) => <option key={c.value} value={c.value}><TD>{c.label}</TD></option>)}
              </select></label>
            <label className="field"><span><T>Assign to</T></span>
              <select className="input" name={`ruleAssignee${i}`} value={r.assigneeId} onChange={(e) => set(i, { assigneeId: e.target.value })}>
                <option value="">{tr('Choose a person')}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
            <label className="check-row"><input type="checkbox" name={`ruleOn${i}`} checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} /><span><T>On</T></span></label>
            <div className="row-wrap">
              <button type="button" className="button small" aria-label={tr('Move up')} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="arrowLeft" size={16} /></button>
              <button type="button" className="button small" aria-label={tr('Move down')} disabled={i === rows.length - 1} onClick={() => move(i, 1)}><Icon name="arrow" size={16} /></button>
              <button type="button" className="button small danger" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Icon name="trash" size={16} /><T>Remove</T></button>
            </div>
          </li>
        ))}
      </ol>
      {open.length > 0 && (
        <div className="notice stack" data-testid="rule-proposals" role="status">
          <h3 className="small" style={{ margin: 0 }}><T>Proposed from your team’s claims</T></h3>
          <p className="small" style={{ margin: 0 }}><T>Nothing changes until you save the rules. A proposal is never applied by itself.</T></p>
          <ul className="plain-list">
            {open.map((p) => (
              <li key={keyOf(p)} className="row-wrap" data-testid="rule-proposal">
                <span><T vars={{ mode: trd(MODE_META[p.mode as keyof typeof MODE_META]?.label ?? p.mode), from: p.originCountry, to: p.destCountry, name: p.assigneeName, n: p.claims }}>{'{mode} from {from} to {to}: {name} claimed {n} of these RFQs, nobody else did.'}</T></span>
                <button type="button" className="button small" data-testid="rule-proposal-add" onClick={() => addProposal(p)}><Icon name="plus" size={16} /><T>Add to the rules</T></button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="save-row">
        <button type="button" className="button" data-testid="rule-add" onClick={() => setRows([...rows, { mode: '', originCountry: '', destCountry: '', cargoType: '', assigneeId: '', enabled: true }])}><Icon name="plus" /><T>Add a rule</T></button>
        <button type="button" className="button primary" disabled={busy} data-testid="rules-save" onClick={() => void save()}><T>Save the rules</T></button>
        {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
      </div>
    </Card>
  );
}
