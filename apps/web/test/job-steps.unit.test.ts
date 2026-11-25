import { describe, expect, it } from 'vitest';
import { currentStep, jobSteps, type StepJob } from '../lib/job-steps';

const job = (o: Partial<StepJob>): StepJob => ({ mode: 'FCL', origin_country: 'CN', destination_country: 'QA', current_department: 'sales', stage: 'enquiry', status: 'open', ...o });
const keys = (j: StepJob) => jobSteps(j).map((s) => s.key);
const states = (j: StepJob) => jobSteps(j).map((s) => `${s.key}:${s.state}`);

describe('the job step bar', () => {
  it('sea FCL: all eight steps, the first one current', () => {
    expect(keys(job({}))).toEqual(['enquiry', 'quote', 'booking', 'documents', 'tracking', 'customs', 'delivery', 'invoice']);
    expect(states(job({}))[0]).toBe('enquiry:current');
  });
  it('sea LCL and air carry the same steps across a border', () => {
    expect(keys(job({ mode: 'LCL' }))).toHaveLength(8);
    expect(keys(job({ mode: 'AIR', origin_country: 'DE', destination_country: 'QA' }))).toHaveLength(8);
  });
  it('road inside one country has no customs step (hidden, not greyed); across a border it does', () => {
    expect(keys(job({ mode: 'FTL', origin_country: 'QA', destination_country: 'QA' }))).not.toContain('customs');
    expect(keys(job({ mode: 'FTL', origin_country: 'QA', destination_country: 'SA' }))).toContain('customs');
  });
  it('a job whose countries are not known yet keeps the customs step', () => {
    expect(keys(job({ origin_country: null, destination_country: null }))).toContain('customs');
  });
  it('where the job is: done steps before, current, future after', () => {
    expect(states(job({ current_department: 'documentation', stage: 'file_opened' }))).toEqual(['enquiry:done', 'quote:done', 'booking:done', 'documents:current', 'tracking:future', 'customs:future', 'delivery:future', 'invoice:future']);
    expect(currentStep({ current_department: 'sales', stage: 'sourcing' })).toBe('enquiry');
    expect(currentStep({ current_department: 'sales', stage: 'awaiting' })).toBe('quote');
    expect(currentStep({ current_department: 'sales', stage: 'booked' })).toBe('booking');
    expect(currentStep({ current_department: 'operations', stage: 'in_transit' })).toBe('tracking');
    expect(currentStep({ current_department: 'customs', stage: 'submitted' })).toBe('customs');
    expect(currentStep({ current_department: 'transport', stage: 'in_delivery' })).toBe('delivery');
    expect(currentStep({ current_department: 'accounts', stage: 'charges' })).toBe('invoice');
  });
  it('a finished job has every step done', () => {
    expect(jobSteps(job({ current_department: 'accounts', stage: 'paid' })).every((s) => s.state === 'done')).toBe(true);
  });
  it('a domestic job that is somehow in Customs still shows the step it is on', () => {
    expect(keys(job({ origin_country: 'QA', destination_country: 'QA', current_department: 'customs', stage: 'declaration_prep' }))).toContain('customs');
  });
});
