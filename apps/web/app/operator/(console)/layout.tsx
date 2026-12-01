import Link from 'next/link';
import { operatorApi } from '@/lib/api';
import { OperatorSignOut } from '@/components/features/operator/OperatorParts';
import { BrandMark } from '@/components/layout/BrandMark';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const me = await operatorApi<{ email: string; display_name: string }>('/me');
  return (
    <>
      <header className="op-banner">
        <div className="op-banner-in">
          <Link href="/operator" className="brand-row"><BrandMark />MARSA platform</Link>
          <nav className="op-nav" aria-label="Platform">
            <Link href="/operator/activity" data-testid="nav-activity">Companies</Link>
            <Link href="/operator/plans" data-testid="nav-plans">Plans</Link>
            <Link href="/operator/gcp-cost" data-testid="nav-gcp-cost">Cloud cost</Link>
            <Link href="/operator/llm-cost" data-testid="nav-llm-cost">Model cost</Link>
          </nav>
          <span className="small muted" style={{ marginInlineStart: 'auto' }}>{me.display_name} · {me.email}</span>
          <OperatorSignOut />
        </div>
      </header>
      <main className="op-main" id="main" style={{ maxInlineSize: 1100, marginInline: 'auto', padding: '24px 16px 48px' }}>
        {children}
      </main>
    </>
  );
}
