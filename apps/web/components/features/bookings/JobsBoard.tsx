'use client';
import type { ReactNode } from 'react';
import { uiText } from '@/lib/tr';
import { ListBoard, type BoardActivity, type BoardConfig, type BoardKpi, type BoardRow } from './ListBoard';

export interface JobsKpis { to_check: number; working: number; paused: number; done: number }

const CONFIG = (title: string, subtitle: string): BoardConfig => ({
  title, subtitle, refHeader: uiText('Job'), testid: 'job-row', idAttr: 'data-job-id', panelKey: 'marsa.jobs.panel', noRows: uiText('No jobs waiting.'),
  stages: [
    { key: 'sales', label: uiText('Sales') }, { key: 'documentation', label: uiText('Documentation') }, { key: 'operations', label: uiText('Operations') },
    { key: 'customs', label: uiText('Customs') }, { key: 'transport', label: uiText('Transport') }, { key: 'accounts', label: uiText('Accounts') },
  ],
  statuses: [
    { key: 'to_check', label: uiText('To check'), icon: 'alert', tone: 'to_check' }, { key: 'working', label: uiText('In progress'), icon: 'clock', tone: 'waiting' },
    { key: 'paused', label: uiText('Paused'), icon: 'pause', tone: 'to_check' }, { key: 'done', label: uiText('Done'), icon: 'check', tone: 'delivered' }, { key: 'lost', label: uiText('Lost'), icon: 'ban', tone: 'lost' },
  ],
  filterStatuses: ['to_check', 'working', 'paused'],
  href: (r) => `/jobs/${r.id}`,
  sub: (r, tr, trd) => {
    if (r.status === 'paused') return (r.paused_reason as string | null) ?? tr('Paused by a customer request');
    if (r.status === 'to_check' && ((r.drafts as number | undefined) ?? 0) > 0) return tr('A message is ready to send');
    return trd(String(r.stage_label ?? ''));
  },
});

/** The Jobs screen: the shared list, with the departments as the stage filter and the four numbers a person watches. */
export function JobsBoard({ title, subtitle, rows, activity, kpis, actions }: { title: string; subtitle: string; rows: BoardRow[]; activity: BoardActivity[]; kpis: JobsKpis; actions: ReactNode }) {
  const cards: BoardKpi[] = [
    { value: kpis.to_check, label: uiText('To check'), note: uiText('needs a person'), filter: { status: 'to_check' } },
    { value: kpis.working, label: uiText('In progress'), note: uiText('moving by itself'), filter: { status: 'working' } },
    { value: kpis.paused, label: uiText('Paused'), note: uiText('customer asked to stop'), filter: { status: 'paused' } },
    { value: kpis.done, label: uiText('Closed'), note: uiText('done or lost'), filter: { status: 'done' } },
  ];
  return <ListBoard config={CONFIG(title, subtitle)} rows={rows} activity={activity} kpis={cards} initial={{ tab: 'todo', stages: [], statuses: [] }} actions={actions} />;
}
