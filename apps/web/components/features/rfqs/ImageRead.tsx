'use client';
import type { CheckAnswers, Refusal as RefusalState } from '@/lib/check';
import { show } from '@/lib/check';
import { Refusal } from './Refusal';
import { formatWhen, IMAGE_FIELD_WORDS } from '@/lib/rfq';
import type { ImageReadView } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { T, TD, useLang, useZone } from '@/components/T';
import { ImageAttachment } from './ImageAttachment';

const MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];
const BOOLEAN_FIELDS = new Set(['dangerous_goods', 'reefer']);

/**
 * Fields read from a scan or a photo are marked, each with the sentence the model transcribed for it and the file it came from, until a person checks them against the attachment and presses
 * "Confirm these fields" (one click, or after correcting a value). Partner requests cannot start before that. The sentences are shown to staff who may edit the RFQ only.
 * The attachment itself is not kept by Spot: it is in the mail, in the mailbox, and is fetched from there to be shown beside the values.
 */
export function ImageRead({ rfqId, view, canEdit, value, onChange, refusal }: { rfqId: string; view: ImageReadView; canEdit: boolean; value: CheckAnswers['image']; onChange: (v: CheckAnswers['image']) => void; refusal: RefusalState | null }) {
  const lang = useLang();
  const zone = useZone();
  const vals = value.vals;
  const setVals = (v: Record<string, string>) => onChange({ ...value, vals: v });
  const files = [...new Set(view.fields.map((f) => f.filename).filter((f): f is string => !!f))];

  return (
    <Card as="section" className="section-card image-read" aria-labelledby="image-h" data-testid="image-read">
      <h2 id="image-h"><span className="chip flag-chip" data-testid="image-read-label"><Icon name="alert" size={16} /><T>Read from an image: check it against the attachment</T></span></h2>
      {view.confirmed ? (
        <p className="status-line ok" role="status" data-testid="rfq-image-confirmed"><Icon name="check" size={18} />
          <span><T>The fields read from the image were checked by</T> <b dir="auto">{view.confirmedBy?.name ?? ''}</b>{view.confirmedAt ? <> · <span className="muted small">{formatWhen(view.confirmedAt, lang, zone)}</span></> : null}.</span></p>
      ) : (
        <p className="lead" style={{ margin: 0 }}><T>Spot read these from a scan or a photo and cannot check them against any text. Compare each one with the attachment, correct what is wrong, then tick that you checked them. Partner requests wait until you do.</T></p>
      )}
      <div className="image-compare">
      <ul className="plain-list image-fields" data-testid="image-fields">
        {view.fields.map((f) => {
          const editing = canEdit && !view.confirmed && f.editable;
          return (
            <li key={f.name} data-field={f.name} className="image-field">
              <div className="row-wrap" style={{ alignItems: 'baseline' }}>
                <span className="field-label"><TD>{IMAGE_FIELD_WORDS[f.name] ?? f.name}</TD></span>
                {editing ? (
                  BOOLEAN_FIELDS.has(f.name) ? (
                    <label className="check-row"><input type="checkbox" name={`image_${f.name}`} checked={vals[f.name] === 'true'} onChange={(e) => setVals({ ...vals, [f.name]: e.target.checked ? 'true' : 'false' })} /><span><T>Yes</T></span></label>
                  ) : f.name === 'mode' ? (
                    <select className="input" name={`image_${f.name}`} value={vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}>{MODES.map((m) => <option key={m} value={m}>{m}</option>)}</select>
                  ) : (
                    <input className="input" name={`image_${f.name}`} dir="auto" value={vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} data-testid={`image-input-${f.name}`} />
                  )
                ) : <b dir="auto" data-testid={`image-value-${f.name}`}>{BOOLEAN_FIELDS.has(f.name) ? (f.value ? <T>Yes</T> : <T>No</T>) : <Latin>{show(f.value)}</Latin>}</b>}
                {f.by === 'person' && <span className="chip" data-testid={`image-by-${f.name}`}><T>Corrected by a person</T></span>}
              </div>
              {f.evidence && (
                <blockquote className="muted small image-evidence" dir="auto" data-testid="image-evidence" style={{ margin: '2px 0 0' }}>“{f.evidence}”</blockquote>
              )}
              {f.filename && <div className="muted small" data-testid="image-file"><T>Attachment:</T> <Latin>{f.filename}</Latin></div>}
            </li>
          );
        })}
      </ul>
      {files.length > 0 && (
        <div className="image-attachments">
          {files.map((name) => <ImageAttachment key={name} rfqId={rfqId} filename={name} fromMailbox={!!view.fromMailbox} auto={!view.confirmed} />)}
        </div>
      )}
      </div>
      <p className="note-box" style={{ margin: 0 }}><Icon name="info" /><span><T>Spot does not keep the attachment: it is fetched from the mailbox only to show it. You can also open the mail there, or the original you uploaded.</T></span></p>
      {canEdit && !view.confirmed && (
        <label className="check-row"><input type="checkbox" name="imageChecked" data-testid="rfq-image-confirm" checked={value.ticked} onChange={(e) => onChange({ ...value, ticked: e.target.checked })} /><span><T>I checked these fields against the attachment</T></span></label>
      )}
      <Refusal answer="image" refusal={refusal} />
    </Card>
  );
}
