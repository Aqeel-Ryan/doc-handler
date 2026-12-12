'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RFQ_STAGE_WORDS, RFQ_STATE_WORDS, tagText, tagTone, type InboxPanelRfq } from '@/lib/inbox';
import { followStep, openable, railState, STEP_WORDS, stepFromState, type StepKey, type WidenEvent, type Widening, type Work } from '@/lib/pane';
import { Icon } from '@/components/ui';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { Outcome } from '@/components/features/outcome/Outcome';
import { AssigneeControls } from '@/components/features/rfqs/RfqActions';
import { About, RouteLine } from './About';
import { PaneMessagesProvider, PaneReloadProvider, usePaneMessageStore } from './refresh';
import { StepContent } from './StepContent';
import { usePaneData } from './usePaneData';

/** The panel's answer with the server's work for this RFQ (rfqWork; absent from an older API, then the step comes from the RFQ's state). */
export type PanelWithWork = InboxPanelRfq & { work?: Work };

/**
 * THE STEP PANE (decision 60): the header (reference, tag, route), the step rail (done / current / later; an earlier step can be opened to look at it), and the content of ONE step, opening on the server's
 * next step. Everything happens here, on the mail screen: nothing navigates (a deep link `/inbox?rfq=…&step=…` is the same screen). The tag is the server's (decision 61): looking at a step changes nothing.
 */
export function StepPane({ p, wish, widening, onWiden, onReloadPanel, onGone }: {
  p: PanelWithWork;
  /** A step asked for by a deep link or the person; a later step than the current one shows the current one. */
  wish?: StepKey | null;
  widening: Widening; onWiden: (e: WidenEvent) => void;
  /** Read the panel again (without look=1): the tag and the next step after an act. */
  onReloadPanel: () => void;
  onGone: () => void;
}) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const won = p.state.status === 'won';
  const current: StepKey = p.work?.step ?? stepFromState({ status: p.state.status, stage: p.state.stage, next: p.next?.key });
  const [viewed, setViewed] = useState<StepKey>(() => openable(current, wish, won));
  // the answers to the person's own acts: kept here, so they stay on screen when the pane follows the work to its next step; forgotten when the person opens a step themselves
  const messages = usePaneMessageStore();
  const open = useCallback((s: StepKey) => { messages.clear(); setViewed(s); }, [messages.clear]);
  const before = useRef(current);
  // KEYBOARD (round 5.4): an act that replaces what the focus is on (the Send that makes its draft go, the one button of a step that moves the pane on) must not throw the focus to the top of the page.
  // The pane remembers the last control the focus was on inside it; when that control is gone (or disabled) and the focus fell to the page, the pane itself takes it (the next Tab is its first control).
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let last: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onIn = (e: FocusEvent) => { last = e.target as Element; };
    const check = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const a = document.activeElement;
        if (!last || (a && a !== document.body) || !document.hasFocus()) return;
        if (!el.contains(last) || (last as HTMLButtonElement).disabled) { last = null; el.focus({ preventScroll: true }); }
      }, 80);
    };
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    el.addEventListener('focusin', onIn);
    el.addEventListener('focusout', check);
    return () => { mo.disconnect(); el.removeEventListener('focusin', onIn); el.removeEventListener('focusout', check); clearTimeout(timer); };
  }, []);
  // the work moved: follow it from the current step; stay on an earlier one the person chose to look at
  useEffect(() => {
    if (before.current === current) return;
    const prev = before.current;
    before.current = current;
    setViewed((v) => followStep(v, prev, current, won));
  }, [current, won]);
  // a new deep link for the same RFQ
  useEffect(() => { if (wish) setViewed(openable(current, wish, won)); }, [wish]);
  useEffect(() => { onWiden({ type: 'show', step: viewed }); }, [viewed]);

  const { data, loaded, gone, failed, reload } = usePaneData(p.rfqId, viewed);
  useEffect(() => { if (gone) onGone(); }, [gone]);
  const reloadAll = useCallback(() => { reload(); onReloadPanel(); }, [reload, onReloadPanel]);

  const rail = railState(current, viewed, won);
  const stateWord = p.state.status === 'open' ? RFQ_STAGE_WORDS[p.state.stage] ?? RFQ_STATE_WORDS.open! : RFQ_STATE_WORDS[p.state.status] ?? p.state.status;
  // the tag: the same words and look as the row's in the mail list (lib/inbox tagText, tagTone), from the same server work
  const tag = p.work ? tagText(p.work, lang, zone) : null;
  const rfq = data.detail?.rfq;
  const manageOutcome = !!(viewed === current && current === 'after_send' && p.state.status === 'open' && p.work?.tag.code !== 'customer_answered' && data.detail?.customerRepliedAfterQuotation === false && data.quotation?.quotation?.status === 'sent' && data.outcome?.canEdit);
  return (
    <div className="rfq-pane" data-testid="rfq-pane" data-step={viewed} data-current={current} data-rfq-id={p.rfqId} ref={root} tabIndex={-1} role="region" aria-label={tr('Work on {ref}', { ref: p.reference })}>
      <div className="panel-head">
        <h2 id="panel-h" className="pane-ref"><bdi dir="ltr" data-testid="panel-ref">{p.reference}</bdi></h2>
        <span className="chip" data-testid="panel-state"><TD>{stateWord}</TD></span>
        {widening.wide
          ? <button type="button" className="button small pane-size" onClick={() => onWiden({ type: 'shrink' })} data-testid="pane-shrink" aria-label={tr('Make the pane narrow again')} title={tr('Make the pane narrow again (Esc)')}><Icon name="minus" size={16} /><T>Narrow</T></button>
          : <button type="button" className="button small pane-size" onClick={() => onWiden({ type: 'widen' })} data-testid="pane-widen" aria-label={tr('Widen the pane over the reading area')} title={tr('Widen the pane over the reading area')}><Icon name="expand" size={16} /><T>Widen</T></button>}
      </div>
      <header className="pane-head">
        {p.work && tag && (
          <p className={`pane-tag${p.work.needsMe ? ' needs-me' : ''}`} data-testid="pane-tag" data-tone={tagTone(p.work.tag.whose)} data-whose={p.work.tag.whose} data-code={p.work.tag.code} data-needs-me={p.work.needsMe ? '' : undefined}>
            <Icon name={p.work.needsMe ? 'alert' : p.work.tag.whose === 'done' ? 'check' : 'clock'} size={14} /><span>{tag}</span>
          </p>
        )}
        <RouteLine p={p} />
        {/* Claim and Pass on read the pane again after their act (the same reload as a step's): the head shows who has it at once */}
        {rfq && (rfq.canClaim || rfq.canPassOn) && <PaneReloadProvider reload={reloadAll}><AssigneeControls rfqId={rfq.id} assignee={rfq.assignee} canClaim={rfq.canClaim} canPassOn={rfq.canPassOn} people={data.people} /></PaneReloadProvider>}
        <p className="small pane-details"><Link className="task-link" href={`/rfqs/${p.rfqId}?from=inbox`} data-testid="pane-details-link"><T>Details and timeline</T></Link></p>
      </header>

      <nav className="pane-rail" aria-label={tr('Steps of this RFQ')} data-testid="pane-rail">
        {/* the step being viewed is the current one: a button here would do nothing, so it is a plain label (the owner, 12 Dec); from an earlier step it is the way back to the current one */}
        {viewed === current
          ? <span className="pane-step-btn" data-static="" data-testid={`pane-step-${current}`} aria-current="step"><TD>{STEP_WORDS[current]}</TD></span>
          : <button type="button" className="pane-step-btn" data-testid={`pane-step-${current}`} onClick={() => open(current)}>
              <TD>{STEP_WORDS[current]}</TD>
            </button>}
        {rail.some((s) => s.mark === 'done') && (
          <details className="pane-history">
            <summary><T>Previous steps</T></summary>
            <ol>
              {rail.filter((s) => s.mark === 'done').map((s) => (
                <li key={s.key}>
                  <button type="button" className="pane-step-btn" data-mark="done" data-testid={`pane-step-${s.key}`} aria-current={s.viewed ? 'step' : undefined}
                    onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); open(s.key); }}>
                    <Icon name="check" size={12} /><TD>{STEP_WORDS[s.key]}</TD>
                  </button>
                </li>
              ))}
            </ol>
          </details>
        )}
      </nav>

      {viewed !== current && (
        <p className="notice pane-back" role="status" data-testid="pane-looking-back">
          <T vars={{ step: trd(STEP_WORDS[viewed]) }}>{'You are looking at an earlier step: {step}.'}</T>{' '}
          <button type="button" className="pane-link task-link" onClick={() => open(current)} data-testid="pane-to-current"><T vars={{ step: trd(STEP_WORDS[current]) }}>{'Back to the next step: {step}'}</T></button>
        </p>
      )}

      <section className="pane-content" aria-label={trd(STEP_WORDS[viewed])} data-testid={`pane-content-${viewed}`}>
        {failed && <p className="form-error" role="alert"><T>The service is not answering. Try again in a moment.</T> <button type="button" className="button small" onClick={reload}><T>Try again</T></button></p>}
        {loaded !== viewed && !failed && <p className="muted small" role="status" aria-busy="true"><T>Reading what is known about this…</T></p>}
        {/* a step's content shows only with its own reads done: a component that acts on what it reads (the comparison opening itself) never acts on another step's data */}
        {loaded === viewed && <PaneReloadProvider reload={reloadAll}><PaneMessagesProvider value={messages.value}><StepContent step={viewed} data={data} panel={p} manageOutcome={manageOutcome} onStep={open} workKey={p.work ? `${p.work.step}|${p.work.tag.code}|${JSON.stringify(p.work.tag.params ?? {})}` : ''} /></PaneMessagesProvider></PaneReloadProvider>}
      </section>
      {viewed !== 'check_request' && <About p={p} />}
      {loaded === viewed && manageOutcome && data.outcome && (
        <details className="pane-secondary" data-testid="manage-rfq">
          <summary><T>Manage RFQ</T></summary>
          <PaneReloadProvider reload={reloadAll}><Outcome rfqId={p.rfqId} data={data.outcome} /></PaneReloadProvider>
        </details>
      )}
    </div>
  );
}
