'use client';
import { useState } from 'react';
import { Banner, Button, ButtonLink, Card, Chip, EmptyState, Icon, Latin, Segmented, StatusPill, StepCard } from '@/components/ui';
import { T, useTr } from '@/components/T';

const TOKENS: Array<[string, string]> = [
  ['--ground', '#F5F6F4'], ['--surface', '#FFFFFF'], ['--ink', '#16242C'], ['--ink-secondary', '#46555E'], ['--hairline', '#DDE2E0'], ['--accent', '#0B6B73'],
  ['--need-bg', '#FFF1E3'], ['--wait-bg', '#E8F0FB'], ['--ok-bg', '#E2F3EC'], ['--chip-bg', '#EEF1F0'], ['--danger', '#A3322A'], ['--rail', '#17303B'],
];

/** Names, references and ports stay Latin in both directions (dir="auto"). */
const SAMPLE = { ref1: 'RFQ-2026-0042', ref2: 'RFQ-2026-0041', c1: 'Gulf Star Trading WLL', c2: 'Al Noor Freight WLL', port: '🇶🇦 Hamad Port' };

export function Specimen() {
  const tr = useTr();
  const [scope, setScope] = useState<'mine' | 'unassigned' | 'passed'>('mine');
  const [tab, setTab] = useState<'todo' | 'all'>('todo');
  return (
    <>
      <div className="stack">
        <h2><T>Colour</T></h2>
        <div className="swatches">{TOKENS.map(([n, v]) => <div key={n} className="swatch"><i style={{ background: v, borderBlockEnd: '1px solid var(--hairline)' }} /><span dir="ltr"><span className="mono">{n}</span><br />{v}</span></div>)}</div>
      </div>
      <div className="stack">
        <h2><T>Type</T></h2>
        <h1 style={{ fontSize: 28 }}><T>A heading, 34 pixels on a wide screen</T></h1>
        <p style={{ margin: 0 }}><T>Body text is 16 pixels. Short words, no jargon.</T></p>
        <p className="secondary" style={{ margin: 0 }}><T>Secondary text is a little smaller and greyer.</T></p>
        <p style={{ margin: 0 }}><Latin className="ref">{SAMPLE.ref1}</Latin> <Latin>{SAMPLE.c1}</Latin> <Latin>{SAMPLE.port}</Latin></p>
      </div>
      <div className="stack">
        <h2><T>Buttons</T></h2>
        <div className="row-wrap">
          <Button variant="primary" icon="plus"><T>New RFQ</T></Button>
          <Button><T>Save</T></Button>
          <Button variant="danger"><T>Disconnect</T></Button>
          <Button disabled><T>Not available</T></Button>
          <ButtonLink href="/rfqs" variant="secondary"><T>Go to RFQs</T></ButtonLink>
        </div>
      </div>
      <div className="stack">
        <h2><T>Status pills and chips</T></h2>
        <div className="row-wrap">
          <StatusPill tone="need"><T>Needs you</T></StatusPill>
          <StatusPill tone="wait"><T>Waiting for a partner</T></StatusPill>
          <StatusPill tone="ok"><T>Done</T></StatusPill>
          <StatusPill tone="neutral"><T>Not yet</T></StatusPill>
        </div>
        <div className="chips"><Chip><T>Sea freight</T></Chip><Chip><T>Air freight</T></Chip><Chip><T>Truck</T></Chip></div>
      </div>
      <div className="stack">
        <h2><T>Cards</T></h2>
        <Card className="card-pad"><b className="card-title"><T>A card</T></b><p style={{ margin: '6px 0 0' }}><T>White on the grey ground, a thin line round it, 16 pixels of curve.</T></p></Card>
        <Card><EmptyState title={<T>Nothing here yet.</T>} icon="inbox"><span><T>An empty state says what will appear and how.</T></span></EmptyState></Card>
      </div>
      <div className="stack">
        <h2><T>Segmented controls</T></h2>
        <div className="controls-row">
          <Segmented label={tr('Whose RFQs')} value={scope} onChange={setScope} options={[{ value: 'mine', label: tr('Mine'), count: 3 }, { value: 'unassigned', label: tr('Unassigned'), count: 2 }, { value: 'passed', label: tr('Passed on by me'), count: 1 }]} />
          <Segmented label={tr('Which RFQs')} value={tab} onChange={setTab} options={[{ value: 'todo', label: tr('To do'), count: 4 }, { value: 'all', label: tr('All') }]} />
        </div>
      </div>
      <div className="stack">
        <h2><T>Banners</T></h2>
        <div className="banners">
          <Banner tone="need"><T>2 unassigned</T></Banner>
          <Banner tone="wait"><T>Waiting for 3 partners to reply</T></Banner>
          <Banner tone="ok"><T>The quotation was sent</T></Banner>
        </div>
      </div>
      <div className="stack">
        <h2><T>Step cards</T></h2>
        <ul className="step-cards">
          <StepCard n={1} title={<T>Check the details</T>} tone="ok" state={<T>Done</T>} />
          <StepCard n={2} title={<T>Ask the partners</T>} tone="wait" state={<T>Waiting</T>} />
          <StepCard n={3} title={<T>Choose a price</T>} tone="need" state={<T>Needs you</T>} />
          <StepCard n={4} title={<T>Send the quotation</T>} tone="neutral" state={<T>Not yet</T>} />
        </ul>
      </div>
      <div className="stack">
        <h2><T>Table</T></h2>
        <div className="data-table"><div className="table-wrap">
          <table className="stack-table">
            <thead><tr><th><T>Reference</T></th><th><T>Customer</T></th><th><T>Status</T></th></tr></thead>
            <tbody>
              <tr><td data-label={tr('Reference')} className="ref"><Latin>{SAMPLE.ref1}</Latin></td><td data-label={tr('Customer')}><Latin>{SAMPLE.c1}</Latin></td><td data-label={tr('Status')}><StatusPill tone="need"><T>Needs you</T></StatusPill></td></tr>
              <tr><td data-label={tr('Reference')} className="ref"><Latin>{SAMPLE.ref2}</Latin></td><td data-label={tr('Customer')}><Latin>{SAMPLE.c2}</Latin></td><td data-label={tr('Status')}><StatusPill tone="wait"><T>Waiting for a partner</T></StatusPill></td></tr>
            </tbody>
          </table>
        </div></div>
        <p className="small muted" style={{ margin: 0 }}><Icon name="info" size={16} /> <T>Under 760 pixels a table stacks into cards.</T></p>
      </div>
    </>
  );
}
