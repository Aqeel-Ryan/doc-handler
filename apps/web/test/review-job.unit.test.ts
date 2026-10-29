import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { JOB_STEPS, JobSteps } from '../components/features/review/JobSteps';
import { GroupTable, type GroupBlock } from '../components/features/review/GroupTable';

describe('JobSteps', () => {
  it('names the four steps, marks the current one, the finished ones, and the ones not needed', () => {
    expect(JOB_STEPS.map((s) => s.label)).toEqual(['Confirm values', 'Decide on problems', 'Send request', 'Summary']);
    const out = renderToStaticMarkup(createElement(JobSteps, { current: 'summary', skipped: ['request'] }));
    expect(out.match(/aria-current="step"/g)).toHaveLength(1);
    expect(out).toContain('job-step done');
    expect(out).toContain('job-step skipped');
    expect(out).toContain('(not needed)');
    expect(out).toContain('(done)');
  });
  it('at the first step nothing is done', () => {
    const out = renderToStaticMarkup(createElement(JobSteps, { current: 'values' }));
    expect(out).not.toContain('job-step done');
    expect(out.match(/job-step todo/g)).toHaveLength(3);
  });
});

describe('GroupTable', () => {
  const def = { label: 'Containers', key: 'number', fields: { number: 'Container no.', seal: 'Seal no.' } };
  const block: GroupBlock = {
    group: 'cargo.containers', cols: ['number', 'seal'],
    rows: [
      { index: 0, cells: { number: { fieldIndex: 0, value: 'MSKU1234560', state: 'todo' }, seal: { fieldIndex: 1, value: 'SL1', state: 'plain' } } },
      { index: 1, cells: { number: { fieldIndex: 2, value: 'MSKU2345670', state: 'wrong' } } },
    ],
  };
  const out = renderToStaticMarkup(createElement(GroupTable, { block, def, active: 2, onSelect: () => {} }));
  it('is one compact table with a column per sub-field and a row per item', () => {
    expect(out).toContain('Containers · 2');
    expect(out.match(/<th scope="col"/g)).toHaveLength(3); // # + two columns
    expect(out.match(/<tr>/g)).toHaveLength(3);
  });
  it('shows what needs attention, what was marked wrong, and which cell is active', () => {
    expect(out).toContain('gcell todo');
    expect(out).toContain('gcell wrong active');
    expect(out).toContain('to confirm');
  });
  it('a cell the document does not have is left empty, not shown as a dash', () => {
    expect(out).toContain('<td></td>');
    expect(out).not.toContain('—');
  });
});
