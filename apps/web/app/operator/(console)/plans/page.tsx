import { operatorApi } from '@/lib/api';
import { Card } from '@/components/ui';
import { PlanForm, type PlanRow } from '@/components/features/operator/OperatorBilling';

/** Plans and limits, as data. A price left empty is "not on file": nothing is shown or invoiced for it. */
export default async function PlansPage() {
  const plans = await operatorApi<PlanRow[]>('/plans');
  return (
    <>
      <div className="page-head"><h1>Plans</h1><p>No price is built in. Leave a price empty and it reads "price not on file" for the company, and no invoice can be issued until it is entered.</p></div>
      <div className="stack">
        <Card className="card-pad"><table data-testid="plans"><thead><tr><th>Plan</th><th>Kind</th><th>Price</th><th>Included</th><th>Extra request</th><th>People / mailboxes</th><th>Modules</th></tr></thead>
          <tbody>{plans.map((p) => (<tr key={p.id} data-testid="plan-row" data-code={p.code}><td><b>{p.name}</b><div className="small muted">{p.code}</div></td><td>{p.kind}</td><td>{p.base_price == null ? 'not on file' : `${p.currency} ${p.base_price}`}</td><td>{p.included_requests} ({p.overage_policy})</td><td>{p.overage_unit_price == null ? 'not on file' : `${p.currency} ${p.overage_unit_price}`}</td><td>{p.max_users ?? '∞'} / {p.max_mailboxes ?? '∞'}</td><td className="small">{p.modules.map((m) => `${m.module}${m.included ? '' : ' (add-on)'}`).join(', ')}</td></tr>))}</tbody></table></Card>
        <Card className="card-pad"><h2 className="card-title">New plan</h2><PlanForm /></Card>
        {plans.map((p) => <details key={p.id}><summary>Edit {p.name}</summary><Card className="card-pad"><PlanForm plan={p} /></Card></details>)}
      </div>
    </>
  );
}
