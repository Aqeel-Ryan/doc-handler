import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { AddCompanyForm } from '@/components/features/operator/AddCompanyForm';

export default function AddCompanyPage() {
  return (
    <div className="page">
      <PageHead title={<T>Add a company</T>} lead={<T>The company is made with its Admin's address and its access dates. The Admin gets a one-time sign-up link; the operator never sees it.</T>} />
      <AddCompanyForm />
    </div>
  );
}
