import { operatorApi } from '@/lib/api';
import { ACTION_LABEL, moment, type OperatorAction } from '@/lib/operator';
import { EmptyState, Latin, PageHead } from '@/components/ui';
import { T, TD } from '@/components/T';

/** Every operator action, newest first: who, what, when, which company. It cannot be changed or deleted (the database refuses it). */
export default async function OperatorHistory() {
  const { actions } = await operatorApi<{ actions: OperatorAction[] }>('/operator/actions?limit=300');
  return (
    <div className="page">
      <PageHead title={<T>History</T>} lead={<T>What the operator did, newest first. This list cannot be changed or deleted.</T>} />
      {actions.length === 0 ? <div className="card"><EmptyState title={<T>Nothing recorded yet.</T>} icon="history" /></div> : (
        <div className="data-table"><div className="table-wrap">
          <table className="stack-table" data-testid="operator-history">
            <thead><tr><th><T>When</T></th><th><T>Who</T></th><th><T>What</T></th><th><T>Company</T></th></tr></thead>
            <tbody>{actions.map((a) => (
              <tr key={a.id}>
                <td className="nowrap"><span dir="ltr">{moment(a.at)}</span></td>
                <td><Latin>{a.operator}</Latin></td>
                <td>{ACTION_LABEL[a.action] ? <TD>{ACTION_LABEL[a.action]!}</TD> : <Latin>{a.action}</Latin>}</td>
                <td>{a.companyName ? <Latin>{a.companyName}</Latin> : ''}</td>
              </tr>
            ))}</tbody>
          </table>
        </div></div>
      )}
    </div>
  );
}
