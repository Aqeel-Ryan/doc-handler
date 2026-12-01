import { BackLink } from '@/components/layout/BackLink';
import { NewCompanyForm } from '@/components/features/operator/OperatorParts';

/** Register a company: its name, country, first Owner and modules. */
export default function NewCompanyPage() {
  return (
    <>
      <BackLink href="/operator">Companies</BackLink>
      <div className="page-head"><h1>New company</h1></div>
      <NewCompanyForm />
    </>
  );
}
