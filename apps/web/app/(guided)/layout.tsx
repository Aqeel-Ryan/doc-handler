import Link from 'next/link';
import { FinishLater } from '@/components/features/guided/Guided';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';
import { getTr } from '@/lib/api';
import { BrandMark } from '@/components/layout/BrandMark';

/** The guided first shipment has its own simple top bar (no sidebar), as in the reference design. */
export default async function GuidedLayout({ children }: { children: React.ReactNode }) {
  const tr = await getTr();
  return (
    <>
      <a className="skip-link" href="#main"><T>Skip to content</T></a>
      <header className="guided-bar">
        <Link href="/today" className="brand-row" aria-label={tr('MARSA home')}><BrandMark /><T>MARSA</T></Link>
        <span style={{ flex: 1 }} />
        <Link href="/help" className="task-link"><Icon name="help" size={18} /><T>&nbsp;Need help?</T></Link>
        <FinishLater />
      </header>
      <main id="main" className="guided-main">{children}</main>
    </>
  );
}
