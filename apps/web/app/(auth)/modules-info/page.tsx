import Link from 'next/link';
import { Card } from '@/components/ui';
import { getTr } from '@/lib/api';
import { T } from '@/components/T';

/** Public: each module on its own, what it includes and what it needs from outside. Prices are not shown here (they are the platform's settings, and none is invented). */
export default async function ModulesInfo() {
  const tr = await getTr();
  const mods: Array<[string, string, string, string]> = [
    ['sales', tr('Sales'), tr('Enquiries, rate sheets, quotes and follow-ups'), tr('Works on its own. When a quote is accepted, the job can be handed to another team by email.')],
    ['ops_docs', tr('Operations & Documentation'), tr('Document checklist and chasing, consistency checks, bookings, tracking'), tr('Works on its own, from emails and uploaded documents or from your TMS.')],
    ['customs', tr('Customs'), tr('Declarations, tariff codes, duties and the filing pack'), tr('Works on its own: a customs request by email opens a job and goes to the declarants.')],
    ['transport', tr('Transport'), tr('Trucking: hauliers, truck bookings, delivery'), tr('Works on its own, from jobs your TMS sends or that you create.')],
    ['accounts', tr('Accounts'), tr('Charges, invoices and payables'), tr('Works on its own, on the jobs your TMS sends or that you create.')],
  ];
  return (
    <div className="stack" style={{ inlineSize: 'min(100%, 760px)' }}>
      <div><div className="eyebrow"><T>MARSA</T></div><h1><T>Choose what you use</T></h1>
        <p className="secondary"><T>Every module can be used alone or with the others. Inbox, document reading, Tasks, Jobs, customers, sanctions screening, Insights and the assistant are always included.</T></p></div>
      {mods.map(([k, name, what, alone]) => (
        <Card key={k} className="card-pad" data-testid="module-info" data-module={k}>
          <h2 className="card-title">{name}</h2>
          <p style={{ margin: 0 }}>{what}</p>
          <p className="small muted">{alone}</p>
          <Link className="button" href={`/register?module=${k}`} data-testid={`start-${k}`}><T>Start with this module</T></Link>
        </Card>
      ))}
      <p className="small muted"><T>Already registered?</T> <Link href="/sign-in" className="task-link"><T>Sign in</T></Link></p>
    </div>
  );
}
