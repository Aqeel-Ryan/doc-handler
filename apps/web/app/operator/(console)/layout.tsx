import Link from 'next/link';
import { getTr, operatorApi } from '@/lib/api';
import { T } from '@/components/T';
import { BrandMark } from '@/components/layout/BrandMark';
import { OperatorSignOut } from '@/components/features/operator/OperatorSignOut';

/** The operator console's frame: a plain top bar (the operator belongs to no company, so there is no company sidebar, no inbox and no assistant). The operator's own session is read here. */
export default async function OperatorLayout({ children }: { children: React.ReactNode }) {
  const me = await operatorApi<{ operator: { email: string } }>('/operator/me');
  const tr = await getTr();
  return (
    <>
      <a className="skip-link" href="#main"><T>Skip to content</T></a>
      <div className="operator-shell">
        <header className="operator-bar">
          <div className="brand-row"><BrandMark /><span><T>MARSA Spot</T></span><span className="operator-tag"><T>Operator console</T></span></div>
          <nav className="operator-nav" aria-label={tr('Operator console')}>
            <Link href="/operator"><T>Companies</T></Link>
            <Link href="/operator/history"><T>History</T></Link>
          </nav>
          <div className="operator-who"><span dir="ltr">{me.operator.email}</span><OperatorSignOut /></div>
        </header>
        <main id="main" tabIndex={-1} data-design="staff" className="operator-main">{children}</main>
      </div>
    </>
  );
}
