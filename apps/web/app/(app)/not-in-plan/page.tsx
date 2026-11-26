import { me as getMe, getTr } from '@/lib/api';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** A page of a module the company does not have: one plain page, no data, no stack trace. The Owner is told what to do; everyone else is told whom to ask. */
export default async function NotInPlan({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const tr = await getTr();
  const { module } = await searchParams;
  const me = await getMe();
  const name = module === 'sales' ? tr('Sales') : module === 'ops_docs' ? tr('Operations & Documentation') : module === 'customs' ? tr('Customs') : module === 'transport' ? tr('Transport') : module === 'accounts' ? tr('Accounts') : null;
  return (
    <>
      <div className="page-head"><h1><T>This is not part of your plan</T></h1></div>
      <Card className="card-pad" data-testid="not-in-plan">
        <p>{name ? tr('{module} is not active for your company.', { module: name }) : tr('This part of MARSA is not active for your company.')}</p>
        <p className="secondary" style={{ marginBlockEnd: 0 }}>{me?.user?.role === 'owner' ? tr('To add it, contact your MARSA account manager. You can see what is on in Settings.') : tr('Ask your administrator.')}</p>
      </Card>
    </>
  );
}
