import Link from 'next/link';
import { FinishLater } from '@/components/features/guided/Guided';
import { Icon } from '@/components/ui';

/** The guided first shipment has its own simple top bar (no sidebar), as in the reference design. */
export default function GuidedLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="guided-bar">
        <Link href="/today" className="brand-row" aria-label="MARSA home"><span className="brand-mark" aria-hidden>M</span>MARSA</Link>
        <span style={{ flex: 1 }} />
        <Link href="/help" className="task-link"><Icon name="help" size={18} />&nbsp;Need help?</Link>
        <FinishLater />
      </header>
      <main id="main" className="guided-main">{children}</main>
    </>
  );
}
