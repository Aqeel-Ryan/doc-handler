import Link from 'next/link';
import { operatorApi } from '@/lib/api';
import { OperatorSignOut } from '@/components/features/operator/OperatorParts';
import { BrandMark } from '@/components/layout/BrandMark';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const me = await operatorApi<{ email: string; display_name: string }>('/me');
  return (
    <main className="op-main" id="main" style={{ maxInlineSize: 1100, marginInline: 'auto', padding: '16px 16px 48px' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBlockEnd: 16 }}>
        <Link href="/operator" className="brand-row"><BrandMark />MARSA platform</Link>
        <Link href="/operator/activity" data-testid="nav-activity">Live activity</Link>
        <Link href="/operator/plans" data-testid="nav-plans">Plans</Link>
        <Link href="/operator/gcp-cost" data-testid="nav-gcp-cost">Cloud cost</Link>
        <Link href="/operator/llm-cost" data-testid="nav-llm-cost">Model cost</Link>
        <span className="small muted" style={{ marginInlineStart: 'auto' }}>{me.display_name} · {me.email}</span>
        <OperatorSignOut />
      </header>
      {children}
    </main>
  );
}
