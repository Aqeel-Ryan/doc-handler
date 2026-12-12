import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { AddCompanyForm } from '@/components/features/operator/AddCompanyForm';

export default function AddSampleCompanyPage() {
  return (
    <div className="page">
      <PageHead title={<T>Add a sample company</T>} lead={<T>A sample company is filled with made-up RFQs, partners and mail, so a prospect can try the flow before connecting a mailbox. No real mail is read in it, nothing leaves it, and every screen says so. The prospect gets a one-time sign-up link; the operator never sees it.</T>} />
      <AddCompanyForm sample />
    </div>
  );
}
