'use client';
import type { CheckAnswers, Refusal as RefusalState } from '@/lib/check';
import { show } from '@/lib/check';
import { Refusal } from './Refusal';
import { formatWhen, IMAGE_FIELD_WORDS } from '@/lib/rfq';
import type { ImageReadField, ImageReadView } from '@/lib/types';
import type { SuggestionItem } from '@/lib/learning';
import { RecommendedItem } from '@/components/features/learning/Recommended';
import { Card, Icon, Latin } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, TD, useLang, useZone } from '@/components/T';
import { ImageAttachment } from './ImageAttachment';

const MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];
const BOOLEAN_FIELDS = new Set(['dangerous_goods', 'reefer']);

/**
 * THE THREE GROUPS (docs/plans/LEARNING.md 3.8, round 3.5), in the right pane's "Check the request" step (decision 60): "From earlier reviews" (a word recommended by the suggested stage, decision 46, with its
 * mark, Edit and Stop), "Confirmed by the mail's text" (a figure the mail's own text states with its unit: image rule 7 (a), decided by the server, the sentence shown; collapsed, one click away) and "Still need
 * you" (the rest). The groups only say what to look at first: the one tick below and the step's button confirm ALL of them as what was on screen. Nothing is learned from a figure; no figure is confirmed alone.
 * With nothing in the first two groups the panel looks as it did before (one list).
 * Round 4.0: rule 7 (b) adds "Confirmed by arithmetic" (a count, weight or volume whose own sentence in the image holds a sum that gives it, the sum shown), beside the text group; a figure the second
 * reading of the image gave otherwise is marked "Two readings differ" (a flag only: the value is the first reading's, nothing is picked).
 *
 * Fields read from a scan or a photo are marked, each with the sentence the model transcribed for it and the file it came from, until a person checks them against the attachment and presses
 * "Confirm these fields" (one click, or after correcting a value). Partner requests cannot start before that. The sentences are shown to staff who may edit the RFQ only.
 * The attachment itself is not kept by Spot: it is in the mail, in the mailbox, and is fetched from there to be shown beside the values.
 */
export function ImageRead({ rfqId, view, canEdit, value, onChange, refusal, memory = [], onEdit }: {
  rfqId: string; view: ImageReadView; canEdit: boolean; value: CheckAnswers['image']; onChange: (v: CheckAnswers['image']) => void; refusal: RefusalState | null;
  /** The image words the server recommends (image_words suggestions not taken in hand by Edit): their fields go in the "From earlier reviews" group. */
  memory?: SuggestionItem[]; onEdit?: (i: SuggestionItem) => void;
}) {
  const lang = useLang();
  const zone = useZone();
  const vals = value.vals;
  const setVals = (v: Record<string, string>) => onChange({ ...value, vals: v });
  const files = [...new Set(view.fields.map((f) => f.filename).filter((f): f is string => !!f))];
  // the three groups: what the server proved by the mail's text, what the suggested stage recommends (only while not confirmed), and the rest
  const open = !view.confirmed;
  const memoryItems = open ? memory.filter((i) => i.kind === 'image_words' && view.fields.some((f) => `image.${f.name}` === i.target)) : [];
  const inMemory = new Set(memoryItems.map((i) => i.target.slice('image.'.length)));
  const proved = open ? view.fields.filter((f) => f.group === 'proved' && !inMemory.has(f.name)) : [];
  const byText = proved.filter((f) => f.proofHow !== 'arithmetic');
  const bySum = proved.filter((f) => f.proofHow === 'arithmetic');
  const need = view.fields.filter((f) => !inMemory.has(f.name) && !proved.includes(f));
  const grouped = memoryItems.length > 0 || proved.length > 0;
  const fieldRow = (f: ImageReadField) => {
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
          {open && f.readingsDiffer && <span className="chip flag-chip" data-testid={`image-two-readings-${f.name}`}><T>Two readings differ</T></span>}
        </div>
        {f.evidence && (
          <blockquote className="muted small image-evidence" dir="auto" data-testid="image-evidence" style={{ margin: '2px 0 0' }}>“{f.evidence}”</blockquote>
        )}
        {f.filename && <div className="muted small" data-testid="image-file"><T>Attachment:</T> <Latin>{f.filename}</Latin></div>}
        {open && f.group === 'proved' && f.proof && f.proofHow !== 'arithmetic' && <div className="muted small" data-testid="image-proof"><T>In the mail’s text:</T> <q dir="auto">{f.proof}</q></div>}
        {open && f.group === 'proved' && f.proof && f.proofHow === 'arithmetic' && <div className="muted small" data-testid="image-proof-sum"><T>The sum in the image:</T> <Latin>{f.proof}</Latin></div>}
      </li>
    );
  };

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
      <div className="image-fields stack" data-testid="image-fields">
        {grouped && memoryItems.length > 0 && (
          <section className="image-group" data-testid="image-group-memory" aria-labelledby="image-g-memory">
            <h3 id="image-g-memory" className="small"><T>From earlier reviews</T></h3>
            <ul className="recommended-list">{memoryItems.map((i) => <RecommendedItem key={i.target} i={i} canEdit={canEdit && !view.confirmed} onEdit={(x) => onEdit?.(x)} />)}</ul>
          </section>
        )}
        {grouped && byText.length > 0 && (
          <details className="image-group" data-testid="image-group-proved">
            <summary><T vars={{ n: byText.length }}>{'Confirmed by the mail’s text ({n})'}</T></summary>
            <p className="muted small" style={{ margin: 0 }}><T>The mail’s own text states each of these figures with its unit, in the sentence shown. Your tick below confirms them with the rest.</T></p>
            <ul className="plain-list">{byText.map(fieldRow)}</ul>
          </details>
        )}
        {grouped && bySum.length > 0 && (
          <details className="image-group" data-testid="image-group-arithmetic">
            <summary><T vars={{ n: bySum.length }}>{'Confirmed by arithmetic ({n})'}</T></summary>
            <p className="muted small" style={{ margin: 0 }}><T>The image’s own figures add up, in the sums shown. Your tick below confirms them with the rest.</T></p>
            <ul className="plain-list">{bySum.map(fieldRow)}</ul>
          </details>
        )}
        {grouped && need.length > 0 && <h3 className="small" data-testid="image-group-need-h"><T>Still need you</T></h3>}
        <ul className="plain-list" data-testid="image-group-need">{need.map(fieldRow)}</ul>
      </div>
      {files.length > 0 && (
        <div className="image-attachments">
          {files.map((name) => <ImageAttachment key={name} rfqId={rfqId} filename={name} fromMailbox={!!view.fromMailbox} auto={!view.confirmed} />)}
        </div>
      )}
      </div>
      <p className="info-line"><InfoTip testId="attachment-kept-note"><T>Spot does not keep the attachment: it is fetched from the mailbox only to show it. You can also open the mail there, or the original you uploaded.</T></InfoTip></p>
      {canEdit && !view.confirmed && (
        <label className="check-row"><input type="checkbox" name="imageChecked" data-testid="rfq-image-confirm" checked={value.ticked} onChange={(e) => onChange({ ...value, ticked: e.target.checked })} /><span><T>I checked these fields against the attachment</T></span></label>
      )}
      {canEdit && !view.confirmed && grouped && (
        <p className="muted small" style={{ margin: 0 }} data-testid="image-groups-note"><T>The tick confirms all the groups above, as shown.</T></p>
      )}
      <Refusal answer="image" refusal={refusal} />
    </Card>
  );
}
