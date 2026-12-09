'use client';
import { REEFER_BOX_ASK, type CargoAnswers, type Refusal as RefusalState } from '@/lib/check';
import { Icon } from '@/components/ui';
import { T, useLang } from '@/components/T';
import { Refusal } from './Refusal';

/**
 * DANGEROUS GOODS AND TEMPERATURE, when the two readings of the mail did not agree (round 5.0, the owner's order: "When the model and the rules disagree on dangerous goods or temperature, the person must
 * answer on 'Check the request' before partners are asked"). One question each, nothing answered for the person: dangerous goods yes / no; a reefer WITH its temperature / not a reefer. The answers are only
 * held here; the one button of "Check the request" posts them (POST /rfqs/:id/check-request, `cargo`), and the partner requests then say so (or not). A refusal is shown beside its question.
 */
export function CargoQuestions({ flags, canEdit, value, onChange, refusal }: {
  flags: ReadonlyArray<{ kind: string; text: string }>; canEdit: boolean; value: CargoAnswers; onChange: (v: CargoAnswers) => void; refusal: RefusalState | null;
}) {
  const lang = useLang();
  const dg = flags.find((f) => f.kind === 'check_dangerous_goods');
  const rf = flags.find((f) => f.kind === 'check_reefer');
  if (!dg && !rf) return null;
  // round 6.4: the temperature question that a reefer CONTAINER raises (the server's sentence, REEFER_BOX_ASK) is not a disagreement of two readings: its own words, and no "not a reefer" answer (change the container type instead)
  const boxAsk = rf?.text === REEFER_BOX_ASK;
  const who = (f: { text: string }) => (f.text === REEFER_BOX_ASK ? <T>The container type says it is a reefer.</T> : /^Only the model/.test(f.text) ? <T>Only the model’s reading of the mail found it; the rules did not.</T> : <T>Only the rules’ reading of the mail found it; it was not confirmed by a second reading.</T>);
  // the server's sentence names the matched word or the values read (never the customer's sentence); it is English, so it is shown in English only
  const detail = (f: { text: string }) => (lang === 'en' ? <p className="muted small" style={{ margin: 0 }} dir="auto" data-testid="cargo-question-detail">{f.text}</p> : null);
  return (
    <div className="notice" data-testid="cargo-questions" role="status">
      <p style={{ margin: '0 0 6px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" /><b><T>Answer these before the partners are asked</T></b></p>
      {dg && (
        <fieldset className="stack" style={{ gap: 6, border: 0, padding: 0, margin: '0 0 8px' }} data-testid="cargo-question" data-kind="dangerous_goods">
          <legend style={{ padding: 0 }}><b><T>Dangerous goods?</T></b> {who(dg)}</legend>
          {detail(dg)}
          {canEdit && <>
            <label className="check-row"><input type="radio" name="cargoDg" data-testid="cargo-dg-yes" checked={value.dg === 'yes'} onChange={() => onChange({ ...value, dg: 'yes' })} /><span><T>Yes, dangerous goods</T></span></label>
            <label className="check-row"><input type="radio" name="cargoDg" data-testid="cargo-dg-no" checked={value.dg === 'no'} onChange={() => onChange({ ...value, dg: 'no' })} /><span><T>No, not dangerous goods</T></span></label>
          </>}
          <Refusal answer="cargo_dangerous_goods" refusal={refusal} />
        </fieldset>
      )}
      {rf && (
        <fieldset className="stack" style={{ gap: 6, border: 0, padding: 0, margin: 0 }} data-testid="cargo-question" data-kind="reefer">
          <legend style={{ padding: 0 }}><b><T>Temperature controlled (a reefer)?</T></b> {who(rf)}</legend>
          {!boxAsk && detail(rf)}
          {canEdit && <>
            <label className="check-row"><input type="radio" name="cargoReefer" data-testid="cargo-reefer-yes" checked={value.reefer === 'yes'} onChange={() => onChange({ ...value, reefer: 'yes' })} /><span><T>Yes, a reefer, at this temperature:</T></span></label>
            {value.reefer === 'yes' && (
              <div className="row-wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
                <label className="field" style={{ margin: 0 }}><span><T>Lowest</T></span><input className="input" name="cargoTempMin" inputMode="decimal" dir="ltr" style={{ width: 90 }} data-testid="cargo-temp-min" value={value.min} onChange={(e) => onChange({ ...value, min: e.target.value })} /></label>
                <label className="field" style={{ margin: 0 }}><span><T>Highest</T></span><input className="input" name="cargoTempMax" inputMode="decimal" dir="ltr" style={{ width: 90 }} data-testid="cargo-temp-max" value={value.max} onChange={(e) => onChange({ ...value, max: e.target.value })} /></label>
                <label className="field" style={{ margin: 0 }}><span><T>Unit</T></span>
                  <select className="input" name="cargoTempUnit" data-testid="cargo-temp-unit" value={value.unit} onChange={(e) => onChange({ ...value, unit: e.target.value === 'F' ? 'F' : 'C' })}>
                    <option value="C">°C</option><option value="F">°F</option>
                  </select>
                </label>
              </div>
            )}
            {value.reefer === 'yes' && <p className="muted small" style={{ margin: 0 }}><T>One figure is enough for a set temperature; give both for a range.</T></p>}
            {boxAsk
              ? <p className="muted small" style={{ margin: 0 }}><T>If it is not a reefer, change the container type of the lane below.</T></p>
              : <label className="check-row"><input type="radio" name="cargoReefer" data-testid="cargo-reefer-no" checked={value.reefer === 'no'} onChange={() => onChange({ ...value, reefer: 'no' })} /><span><T>No, not a reefer</T></span></label>}
          </>}
          <Refusal answer="cargo_reefer" refusal={refusal} />
        </fieldset>
      )}
    </div>
  );
}
