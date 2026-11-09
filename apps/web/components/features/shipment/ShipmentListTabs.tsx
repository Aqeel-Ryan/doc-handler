import Link from 'next/link';
import { Icon, type IconName } from '@/components/ui';

export type ShipmentListTab = 'active' | 'unassigned' | 'archived' | 'deleted';

/** Tabs across the shipment lists: All, Unassigned (for people who see every shipment), Archived, Recently deleted. Same look as the shipment page's section tabs. */
export function ShipmentListTabs({ current, seesAll, q }: { current: ShipmentListTab; seesAll: boolean; q?: string }) {
  const withQ = (base: string, extra?: string) => {
    const p = new URLSearchParams(extra);
    if (q) p.set('q', q);
    return `${base}${p.size ? `?${p}` : ''}`;
  };
  const tabs: Array<{ key: ShipmentListTab; label: string; icon: IconName; href: string }> = [
    { key: 'active', label: 'All shipments', icon: 'box', href: withQ('/shipments') },
    ...(seesAll ? [{ key: 'unassigned' as const, label: 'Unassigned', icon: 'users' as const, href: withQ('/shipments', 'unassigned=1') }] : []),
    { key: 'archived', label: 'Archived', icon: 'archive', href: withQ('/shipments', 'archived=1') },
    { key: 'deleted', label: 'Recently deleted', icon: 'trash', href: '/shipments/deleted' },
  ];
  return (
    <nav className="stab-nav" aria-label="Shipment lists" style={{ marginBlockEnd: 16 }}>
      {tabs.map((t) => (
        <Link key={t.key} className={`stab ${t.key === current ? 'on' : ''}`} aria-current={t.key === current ? 'page' : undefined} href={t.href}>
          <Icon name={t.icon} size={18} />{t.label}
        </Link>
      ))}
    </nav>
  );
}
