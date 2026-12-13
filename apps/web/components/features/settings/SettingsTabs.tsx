import Link from 'next/link';
import { getTr } from '@/lib/api';
import { T } from '@/components/T';

/** The coordinator's three settings pages as tabs on top of each: Place aliases, Sanctions lists, What Spot has learned (owner, 13 Dec). */
export async function SettingsTabs({ current }: { current: 'aliases' | 'sanctions' | 'learning' }) {
  const tr = await getTr();
  const tab = (id: typeof current, href: string, label: React.ReactNode, testId: string) => (
    <Link key={id} href={href} className={`button small${current === id ? ' primary' : ''}`} aria-current={current === id ? 'page' : undefined} data-testid={testId}>{label}</Link>
  );
  return (
    <nav className="row-wrap settings-tabs" aria-label={tr('Settings')} data-testid="settings-tabs">
      {tab('aliases', '/settings', <T>Place aliases</T>, 'settings-tab-aliases')}
      {tab('sanctions', '/settings/sanctions', <T>Sanctions lists</T>, 'settings-sanctions-link')}
      {tab('learning', '/settings/learning', <T>What Spot has learned</T>, 'settings-learning-link')}
    </nav>
  );
}
