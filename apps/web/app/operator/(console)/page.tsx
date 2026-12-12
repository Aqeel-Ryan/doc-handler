import { operatorApi } from '@/lib/api';
import type { OperatorCompany } from '@/lib/operator';
import { ButtonLink, EmptyState, PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { CompaniesTable } from '@/components/features/operator/CompaniesTable';

/** The companies: name, country, access dates, state and health figures only. Never RFQs, mail, prices, customers, partners or documents: the API holds no such field. */
export default async function OperatorHome() {
  const { companies } = await operatorApi<{ companies: OperatorCompany[] }>('/operator/companies');
  return (
    <div className="page">
      <PageHead title={<T>Companies</T>} lead={<T>Each company shows how much it is used, never what it holds. Access dates decide what its people can do.</T>}
        action={<span className="row-actions"><ButtonLink variant="primary" href="/operator/companies/new" data-testid="operator-add"><T>Add a company</T></ButtonLink><ButtonLink href="/operator/companies/sample" data-testid="operator-add-sample"><T>Add a sample company</T></ButtonLink></span>} />
      {companies.length === 0 ? <div className="card"><EmptyState title={<T>No company yet.</T>} icon="history" /></div> : <CompaniesTable companies={companies} />}
    </div>
  );
}
