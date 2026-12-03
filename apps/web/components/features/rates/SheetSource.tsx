'use client';
import { T } from '@/components/T';

/** The label of a price that came from the company's own rate sheet: never a partner's name. Internal only: the quotation and its PDF say nothing about sheets. */
export function SheetSource({ name, version, lineNo }: { name: string; version: number; lineNo: number }) {
  return (
    <div data-testid="sheet-source" data-sheet-name={name} data-sheet-version={version} data-sheet-line={lineNo}>
      <b><T>From your rate sheet</T></b>
      <div className="small muted" dir="auto"><T vars={{ name, version, line: lineNo }}>{'Sheet “{name}”, version {version}, line {line}'}</T></div>
    </div>
  );
}
