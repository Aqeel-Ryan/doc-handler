'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { defaultCustomerRole, equipmentBody, EQUIPMENT, IMAGE_FIELD_WORDS, isMode, MODE_META, piecesLines, transPref } from '@/lib/rfq';
import type { Customer, Mode, Resolution } from '@/lib/types';
import { uiText } from '@/lib/tr';
import { Card, Icon, Latin } from '@/components/ui';
import { useNotice } from '@/components/ui/Notice';
import { T, TD, useTr } from '@/components/T';
import { PlaceField, emptyPlace, placeFromResolution, type PlaceValue } from '@/components/features/places/PlaceField';
import { ModePicker } from '@/components/features/rfqs/ModePicker';
import { CargoFields, EquipmentFields, cargoBody, emptyCargo, type CargoState } from '@/components/features/rfqs/CargoFields';
import { emptyParties, PARTY_ROLES, PartyFields, type PartyDraft } from '@/components/features/rfqs/RfqParties';
import { paneHref } from '@/lib/pane';

/** What the paste reader returns (POST /rfqs/read-text). Every field may be missing: a missing one is left blank, never guessed. */
interface ReadResult {
  customerName?: string | null; contactName?: string | null; contactEmail?: string | null;
  /** Addresses written inside an instruction ("send ... to", "cc", "أرسل"): never put in the contact email. */
  mentionedEmails?: string[];
  lane?: { mode?: string | null; origin?: Resolution | null; dest?: Resolution | null; equipment?: Record<string, unknown> | null } | null;
  cargo?: Partial<Record<'goods' | 'weightKg' | 'volumeCbm' | 'pieces' | 'dangerousGoods' | 'reefer' | 'outOfGauge' | 'incoterm' | 'readyDate' | 'neededBy' | 'transshipmentPref' | 'viaHub', unknown>> | null;
  incoterm?: string | null; flags?: unknown[]; assumptions?: unknown[]; questions?: unknown[];
  /** Two modes or an inland place beyond a port in the pasted words: reported, never a lane. */
  possibleSecondLeg?: { kind: string; evidence: string } | null;
  /** Both legs were plain in the pasted words: the second lane is already made. */
  secondLane?: { mode: string; origin?: Resolution | null; dest?: Resolution | null; equipment?: Record<string, unknown> | null } | null;
  /** The consignee, shipper and notify party the text names (rules only). */
  parties?: Array<{ role: 'consignee' | 'shipper' | 'notify'; name: string }>;
  /** Set when the read came from an image. */
  imageRead?: { fields: ImageReadFields };
}
/** What "Read an image" returns per field: the value, the sentence the model transcribed for it and the file. */
type ImageReadFields = Array<{ name: string; value: string | number | boolean | null; evidence: string; attachmentId: string | null; filename: string | null }>;
const MAX_IMAGES = 5;
const toBase64 = (f: File): Promise<string> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => no(r.error);
  r.readAsDataURL(f);
});
const asText = (x: unknown): string => (typeof x === 'string' ? x : x && typeof x === 'object' && 'text' in x ? String((x as { text: unknown }).text) : '');
const str = (x: unknown): string => (x === null || x === undefined ? '' : Array.isArray(x) ? piecesLines(x).join('\n') : String(x));

const SUMMARY_LABELS = {
  customer: uiText('customer'), contactName: uiText('contact name'), contactEmail: uiText('contact email'), mode: uiText('mode'), origin: uiText('origin'), destination: uiText('destination'),
  equipment: uiText('equipment'), goods: uiText('goods'), weight: uiText('weight'), volume: uiText('volume'), pieces: uiText('pieces'), incoterm: uiText('Incoterm'), ready: uiText('cargo ready'), neededBy: uiText('needed by'),
};

export function NewRfqForm({ home }: { home: string }) {
  const tr = useTr();
  const router = useRouter();
  // customer
  const { ask, popup: noticePopup } = useNotice();
  const [custMode, setCustMode] = useState<'existing' | 'new'>('existing');
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer[] | null>(null);
  const [fresh, setFresh] = useState({ name: '', email: '', contactName: '' });
  const [similar, setSimilar] = useState<Customer[]>([]);
  const qSeq = useRef(0);
  // lane
  const [mode, setMode] = useState<Mode | null>(null);
  const [origin, setOrigin] = useState<PlaceValue>(emptyPlace);
  const [dest, setDest] = useState<PlaceValue>(emptyPlace);
  const [equip, setEquip] = useState<Record<string, string>>({});
  // cargo
  const [cargo, setCargo] = useState<CargoState>(emptyCargo);
  const [roleTouched, setRoleTouched] = useState(false);
  const [parties, setParties] = useState<PartyDraft>(emptyParties);
  const [partiesRead, setPartiesRead] = useState<Record<string, string>>({});   // role -> the name the reader found, so an unchanged one is kept as read
  // paste
  const [paste, setPaste] = useState('');
  const [mentioned, setMentioned] = useState<string[]>([]);   // "address mentioned in the text, not used"
  const [reading, setReading] = useState(false);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [summary, setSummary] = useState<null | { filled: string[]; blank: string[]; notes: string[]; questions: string[] }>(null);
  const [source, setSource] = useState<'form' | 'paste'>('form');
  const [secondLeg, setSecondLeg] = useState<string | null>(null);
  /** The second lane read from the words (decision 7). It starts where lane 1 ends, so it follows any change to lane 1's destination; "Remove" drops it. */
  const [then, setThen] = useState<{ mode: Mode; dest: PlaceValue; equip: Record<string, string> } | null>(null);
  // read an image (a scan or a photo): the fields read, each with the sentence the model transcribed for it
  const [files, setFiles] = useState<File[]>([]);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgMsg, setImgMsg] = useState<string | null>(null);
  const [imageRead, setImageRead] = useState<ImageReadFields | null>(null);
  // send
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const suggestedRole = defaultCustomerRole(dest.locode, origin.locode, home);
  const role = roleTouched ? cargo.customerRole : suggestedRole;

  async function search(term: string) {
    setQ(term);
    const mine = ++qSeq.current;
    if (term.trim().length < 2) return setFound(null);
    const r = await apiFetch(`/customers?q=${encodeURIComponent(term.trim())}`).catch(() => null);
    if (mine !== qSeq.current || !r || !r.ok) return;
    setFound((await r.json()) as Customer[]);
  }

  async function readText() {
    if (!paste.trim()) return setReadErr(tr('Paste the request first.'));
    if (!(await ask('ai-read-text'))) return;   // the AI-reading notice: asked once
    setReading(true); setReadErr(null); setSummary(null);
    const r = await apiFetch('/rfqs/read-text', json('POST', { text: paste })).catch(() => null);
    setReading(false);
    if (!r || !r.ok) return setReadErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    const { read } = (await r.json()) as { read: ReadResult };
    setImageRead(null);
    await applyRead(read);
  }

  /** Fills the form from what a reader found (the pasted text or an image): nothing is guessed, what was not read stays blank, and the summary says which is which. */
  async function applyRead(read: ReadResult) {
    const filled: string[] = []; const blank: string[] = [];
    const mark = (ok: boolean, label: string) => (ok ? filled : blank).push(label);

    const name = read.customerName?.trim() ?? '';
    if (name || read.contactEmail || read.contactName) {
      setCustMode('new'); setPicked(null);
      setFresh({ name, email: read.contactEmail ?? '', contactName: read.contactName ?? '' });
      if (name) { const s = await apiFetch(`/customers?q=${encodeURIComponent(name)}`).catch(() => null); setSimilar(s && s.ok ? ((await s.json()) as Customer[]) : []); }
    }
    mark(!!name, SUMMARY_LABELS.customer); mark(!!read.contactName, SUMMARY_LABELS.contactName); mark(!!read.contactEmail, SUMMARY_LABELS.contactEmail);

    const lane = read.lane ?? {};
    const m = lane.mode && isMode(lane.mode.toUpperCase()) ? (lane.mode.toUpperCase() as Mode) : null;
    if (m) setMode(m);
    mark(!!m, SUMMARY_LABELS.mode);
    const o = placeFromResolution(lane.origin); const d = placeFromResolution(lane.dest);
    setOrigin(o); setDest(d);
    mark(!!lane.origin && lane.origin.status !== 'empty', SUMMARY_LABELS.origin); mark(!!lane.dest && lane.dest.status !== 'empty', SUMMARY_LABELS.destination);
    const eq: Record<string, string> = {};
    if (m) for (const f of EQUIPMENT[m]) { const v = lane.equipment?.[f.key]; if (v !== undefined && v !== null && v !== '') eq[f.key] = String(v); }
    setEquip(eq); mark(Object.keys(eq).length > 0, SUMMARY_LABELS.equipment);

    const c = read.cargo ?? {};
    const inc = (read.incoterm ?? str(c.incoterm)).toUpperCase();
    setCargo({
      ...emptyCargo, goods: str(c.goods), weightKg: str(c.weightKg), volumeCbm: str(c.volumeCbm), pieces: str(c.pieces),
      dangerousGoods: c.dangerousGoods === true, reefer: c.reefer === true, outOfGauge: c.outOfGauge === true, incoterm: inc,
      readyDate: str(c.readyDate).slice(0, 10), neededBy: str(c.neededBy).slice(0, 10),
      pref: transPref(c.transshipmentPref), viaHub: { ...emptyPlace, text: str(c.viaHub) },
    });
    setRoleTouched(false);
    mark(!!str(c.goods), SUMMARY_LABELS.goods); mark(!!str(c.weightKg), SUMMARY_LABELS.weight); mark(!!str(c.volumeCbm), SUMMARY_LABELS.volume); mark(!!str(c.pieces), SUMMARY_LABELS.pieces);
    mark(!!inc, SUMMARY_LABELS.incoterm); mark(!!str(c.readyDate), SUMMARY_LABELS.ready); mark(!!str(c.neededBy), SUMMARY_LABELS.neededBy);
    setSummary({ filled, blank, notes: [...(read.flags ?? []), ...(read.assumptions ?? [])].map(asText).filter(Boolean), questions: (read.questions ?? []).map(asText).filter(Boolean) });
    setSource('paste');
    setSecondLeg(read.possibleSecondLeg?.evidence?.slice(0, 200) ?? null);
    const sl = read.secondLane, sm = sl?.mode && isMode(sl.mode.toUpperCase()) ? (sl.mode.toUpperCase() as Mode) : null;
    if (sl && sm) {
      const seq: Record<string, string> = {};
      for (const f of EQUIPMENT[sm]) { const v = sl.equipment?.[f.key]; if (v !== undefined && v !== null && v !== '') seq[f.key] = String(v); }
      setThen({ mode: sm, dest: placeFromResolution(sl.dest), equip: seq });
    } else setThen(null);
    setMentioned(read.mentionedEmails ?? []);
    const pd = emptyParties(); const pr: Record<string, string> = {};
    for (const p of read.parties ?? []) { pd[p.role] = { name: p.name, country: '' }; pr[p.role] = p.name; }
    setParties(pd); setPartiesRead(pr);
  }

  async function readImage() {
    if (!files.length) return setImgMsg(tr('Choose the images first.'));
    if (!(await ask('ai-read-image'))) return;
    setImgBusy(true); setImgMsg(null); setSummary(null);
    const payload = await Promise.all(files.map(async (f) => ({ filename: f.name, mime: f.type, base64: await toBase64(f) }))).catch(() => null);
    if (!payload) { setImgBusy(false); return setImgMsg(tr('One of the files could not be opened.')); }
    const r = await apiFetch('/rfqs/read-image', json('POST', { files: payload })).catch(() => null);
    setImgBusy(false);
    if (!r || !r.ok) return setImgMsg(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    const out = (await r.json()) as { status: 'read' | 'capped' | 'unreadable' | 'none'; message?: string; read?: ReadResult; files: Array<{ filename: string; status: string; reason: string | null }> };
    if (out.status !== 'read' || !out.read) {
      setImageRead(null);
      return setImgMsg(out.status === 'capped' ? tr('Today’s limit for reading images has been reached. Enter the figures by hand.') : tr('The image could not be read, so nothing was filled in. Enter the request by hand below.'));
    }
    setImageRead(out.read.imageRead?.fields ?? []);
    await applyRead(out.read);
    setSource('paste');
    const skipped = out.files.filter((f) => f.status === 'not_read').length;
    if (skipped) setImgMsg(tr('{n} of the files were not read (over the limit, or not a picture or a scanned page).', { n: skipped }));
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const customer = custMode === 'existing' ? (picked ? { id: picked.id } : null) : (fresh.name.trim() ? { name: fresh.name.trim(), email: fresh.email.trim() || undefined, contactName: fresh.contactName.trim() || undefined } : null);
    if (!customer) return setErr(tr('Pick the customer, or type a new one.'));
    if (!mode) return setErr(tr('Choose the mode: sea full container, sea part container, air, or a truck.'));
    if (!origin.text.trim() || !dest.text.trim()) return setErr(tr('Type where it ships from and where it goes to.'));
    setBusy(true);
    const body = {
      customer, source,
      lane: { mode, originText: origin.text.trim(), originLocode: origin.locode ?? undefined, destText: dest.text.trim(), destLocode: dest.locode ?? undefined, equipment: equipmentBody(mode, equip) },
      cargo: cargoBody({ ...cargo, customerRole: role }), incoterm: cargo.incoterm || undefined, possibleSecondLeg: secondLeg ? { evidence: secondLeg } : undefined,
      secondLane: then ? { mode: then.mode, originText: dest.text.trim(), originLocode: dest.locode ?? undefined, destText: then.dest.text.trim(), destLocode: then.dest.locode ?? undefined, equipment: equipmentBody(then.mode, then.equip) } : undefined,
      mentionedEmails: source === 'paste' && mentioned.length ? mentioned : undefined,
      imageRead: imageRead ? { fields: Object.fromEntries(imageRead.filter((f) => f.evidence).map((f) => [f.name, { evidence: f.evidence, attachmentId: f.attachmentId, filename: f.filename }])) } : undefined,
      parties: Object.fromEntries(PARTY_ROLES.filter((r) => parties[r].name.trim()).map((r) => [r, { name: parties[r].name.trim(), country: parties[r].country.trim() || undefined, fromMail: partiesRead[r] === parties[r].name.trim() }])),
    };
    const r = await apiFetch('/rfqs', json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    const made = (await r.json()) as { id: string };
    router.push(paneHref(made.id, 'check_request'));   // its pane in the inbox, on "Check the request" (decision 60)
  }

  return (
    <form className="form-stack wide" onSubmit={create} noValidate data-testid="new-rfq-form">
      <Card as="section" className="section-card" aria-labelledby="paste-h">
        <h2 id="paste-h"><T>Paste a request from WhatsApp, a phone note or an email</T></h2>
        <p className="lead"><T>Spot fills the form below from it. You check it before anything is made.</T></p>
        <label className="field"><span className="visually-hidden"><T>The request</T></span>
          <textarea name="pasteText" data-testid="paste-box" dir="auto" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={tr('Please quote 2 x 40HC Shanghai to Hamad, contact Ahmed')} /></label>
        <div className="save-row">
          <button type="button" className="button" data-testid="paste-read" disabled={reading} onClick={() => void readText()}><Icon name="sparkles" /><T>Read it and fill the form</T></button>
          {reading && <span className="muted" role="status"><T>Reading...</T></span>}
        </div>
        {readErr && <p className="form-error" role="alert" style={{ margin: 0 }}>{readErr}</p>}
        {summary && (
          <div className="note-box stack" data-testid="paste-summary" role="status">
            <div>
              <p style={{ margin: 0 }}><b><T>Read from the text:</T></b>{' '}{summary.filled.length ? summary.filled.map((l, i) => <span key={l}>{i > 0 ? ', ' : ''}<TD>{l}</TD></span>) : <T>nothing</T>}.</p>
              <p style={{ margin: 0 }}><b><T>Left blank:</T></b>{' '}{summary.blank.length ? summary.blank.map((l, i) => <span key={l}>{i > 0 ? ', ' : ''}<TD>{l}</TD></span>) : <T>nothing</T>}.</p>
              <p style={{ margin: '6px 0 0' }}><T>Check each one before you create the RFQ.</T></p>
            </div>
            {summary.notes.length > 0 && <ul className="plain-list" data-testid="paste-notes">{summary.notes.map((n) => <li key={n} dir="auto">{n}</li>)}</ul>}
            {summary.questions.length > 0 && <div><b><T>Still to ask the customer</T></b><ul className="plain-list">{summary.questions.map((n) => <li key={n} dir="auto">{n}</li>)}</ul></div>}
          </div>
        )}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="image-nh" data-testid="read-image-card">
        <h2 id="image-nh"><T>Read an image</T></h2>
        <p className="lead"><T>A scan or a photo of a request: up to 5 images or a scanned PDF of up to 10 pages, 5 MB each. You check what Spot read against the picture, and confirm it on the RFQ before partners are asked.</T></p>
        <label className="field"><span className="visually-hidden"><T>The images</T></span>
          <input className="input" type="file" name="imageFiles" data-testid="image-files" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" onChange={(e) => { setFiles(Array.from(e.target.files ?? []).slice(0, MAX_IMAGES + 7)); setImgMsg(null); }} /></label>
        <div className="save-row">
          <button type="button" className="button" data-testid="image-read" disabled={imgBusy || files.length === 0} onClick={() => void readImage()}><Icon name="sparkles" /><T>Read the image and fill the form</T></button>
          {imgBusy && <span className="muted" role="status"><T>Reading...</T></span>}
        </div>
        {imgMsg && <p className="form-error" role="alert" data-testid="image-message" style={{ margin: 0 }}>{imgMsg}</p>}
        {imageRead && (
          <div className="note-box stack" data-testid="image-summary" role="status">
            <p style={{ margin: 0 }}><b><T>Read from an image: check it against the attachment</T></b></p>
            <ul className="plain-list">
              {imageRead.map((f) => <li key={f.name} data-field={f.name}><b><TD>{IMAGE_FIELD_WORDS[f.name] ?? f.name}</TD>:</b> <Latin>{String(f.value ?? '')}</Latin><span className="muted small" dir="auto" style={{ display: 'block' }}>“{f.evidence}”</span></li>)}
            </ul>
            <p style={{ margin: 0 }}><T>Check each one before you create the RFQ.</T></p>
          </div>
        )}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="cust-h">
        <h2 id="cust-h"><T>Customer</T></h2>
        <div className="seg-group" role="group" aria-label={tr('Which customer')}>
          <button type="button" className="seg-btn" aria-pressed={custMode === 'existing'} onClick={() => setCustMode('existing')}><T>A customer we have</T></button>
          <button type="button" className="seg-btn" aria-pressed={custMode === 'new'} onClick={() => setCustMode('new')}><T>A new customer</T></button>
        </div>
        {custMode === 'existing' ? (
          <div className="stack">
            {picked && <p className="status-line ok" data-testid="customer-picked"><Icon name="check" size={18} /><Latin>{picked.name}</Latin> <button type="button" className="button small" onClick={() => setPicked(null)}><T>Change</T></button></p>}
            {!picked && (
              <>
                <label className="field"><span><T>Search customers</T></span><input className="input" name="customerSearch" dir="auto" autoComplete="off" value={q} onChange={(e) => void search(e.target.value)} /></label>
                {found && (found.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No customer by that name. Choose "A new customer" to add one.</T></p> : (
                  <ul className="pick-list" data-testid="customer-results">
                    {found.map((c) => <li key={c.id}><button type="button" className="button" data-testid="customer-result" onClick={() => { setPicked({ id: c.id, name: c.name }); setFound(null); }}><Latin>{c.name}</Latin>{c.country && <span className="muted small">{c.country}</span>}</button></li>)}
                  </ul>
                ))}
              </>
            )}
          </div>
        ) : (
          <div className="stack">
            {similar.length > 0 && (
              <div className="note-box stack" data-testid="customer-similar">
                <b><T>These customers have a similar name. Use one if it is the same company.</T></b>
                <ul className="pick-list">{similar.map((c) => <li key={c.id}><button type="button" className="button" onClick={() => { setPicked({ id: c.id, name: c.name }); setCustMode('existing'); setSimilar([]); }}><T>Use</T> <Latin>{c.name}</Latin></button></li>)}</ul>
              </div>
            )}
            <label className="field"><span><T>Company name</T></span><input className="input" name="customerName" dir="auto" value={fresh.name} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} /></label>
            <div className="row-2">
              <label className="field"><span><T>Contact name</T></span><input className="input" name="contactName" dir="auto" value={fresh.contactName} onChange={(e) => setFresh({ ...fresh, contactName: e.target.value })} /></label>
              <label className="field"><span><T>Contact email</T></span><input className="input" type="email" name="contactEmail" dir="ltr" value={fresh.email} onChange={(e) => setFresh({ ...fresh, email: e.target.value })} /></label>
            </div>
            {fresh.email.trim() && <p className="muted" data-testid="address-unconfirmed-hint" style={{ margin: 0 }}><T>Address not confirmed until you confirm it on the RFQ page: a quotation or questions cannot be sent to it before.</T></p>}
            {mentioned.length > 0 && <p className="muted" data-testid="paste-mentioned" style={{ margin: 0 }}><T>Address mentioned in the text, not used:</T> {mentioned.map((a, i) => <span key={a}>{i ? ', ' : ''}<Latin>{a}</Latin></span>)}</p>}
          </div>
        )}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="lane-h">
        <h2 id="lane-h"><T>Lane</T></h2>
        <p className="lead"><T>One lane: where it ships from, where it goes, and how. A second lane can be added later.</T></p>
        <ModePicker value={mode} onChange={(m) => { setMode(m); setEquip({}); }} />
        <div className="row-2 lane-places">
          <PlaceField label={tr('From')} name="origin" kind={mode ? MODE_META[mode].place : 'sea'} value={origin} onChange={setOrigin} />
          <PlaceField label={tr('To')} name="dest" kind={mode ? MODE_META[mode].place : 'sea'} value={dest} onChange={setDest} />
        </div>
        {mode ? <EquipmentFields mode={mode} value={equip} onChange={setEquip} /> : <p className="muted small" style={{ margin: 0 }}><T>Choose a mode to see what to fill in for it.</T></p>}
        {then && (
          <div className="note-box" data-testid="second-lane-read">
            <p style={{ margin: 0 }}><b><T>The second lane</T></b>: <b><TD>{MODE_META[then.mode].label}</TD></b> · <bdi dir="auto">{dest.text || '?'}</bdi> <Icon name="arrow" size={14} /> <bdi dir="auto">{then.dest.text || '?'}</bdi>{EQUIPMENT[then.mode].filter((q) => then.equip[q.key]).map((q) => <span key={q.key}> · <TD>{q.label}</TD>: <Latin>{then.equip[q.key]}</Latin></span>)}</p>
            <button type="button" className="button small" onClick={() => setThen(null)} data-testid="second-lane-remove"><T>Remove the second lane</T></button>
          </div>
        )}
      </Card>

      <Card as="section" className="section-card">
        <CargoFields hubKind={mode ? MODE_META[mode].place : 'sea'} value={{ ...cargo, customerRole: role }} roleSuggested={!roleTouched} onChange={(v) => { if (v.customerRole !== role) setRoleTouched(true); setCargo(v); }} />
      </Card>

      <Card as="section" className="section-card" aria-labelledby="parties-nh">
        <h2 id="parties-nh"><T>Parties named on the shipment</T></h2>
        <p className="lead"><T>Optional. The consignee, the shipper and the notify party, if you know them. Each is checked against your sanctions lists.</T></p>
        <PartyFields value={parties} onChange={setParties} />
      </Card>

      {err && <p className="form-error" role="alert" data-testid="form-error" style={{ margin: 0 }}>{err}</p>}
      <div className="save-row">
        <button type="submit" className="button primary" disabled={busy} data-testid="create-rfq"><Icon name="check" /><T>Create the RFQ</T></button>
      </div>
      {noticePopup}
    </form>
  );
}
