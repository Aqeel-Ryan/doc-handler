'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { ROLE_NAME } from '@/lib/roles';
import type { Me } from '@/lib/types';
import { Icon, type IconName } from '@/components/ui';


/** White sidebar: brand, New shipment, Today, Review, All shipments, Help, the tour box and the user menu. */
export function Sidebar({ me, counts, lang }: { me: Me | null; counts: { today: number; review: number; alerts: number }; lang: 'en' | 'ar' }) {
  const path = usePathname();
  const router = useRouter();
  const can = (p: string) => !!me?.permissions.includes(p);
  const link = (href: string, label: string, icon: IconName, count?: number) => {
    const current = href === '/shipments' ? path === '/shipments' || path.startsWith('/shipments/') : path.startsWith(href);
    return (
      <Link href={href} className="side-link" aria-current={current ? 'page' : undefined}>
        <Icon name={icon} />
        <span>{label}</span>
        {count ? <span className="badge" aria-label={`${count} ${label === 'Alerts' ? 'unread' : 'waiting'}`}>{count}</span> : null}
      </Link>
    );
  };
  return (
    <nav className="sidebar" aria-label="Main">
      <Link href="/today" className="brand-row" aria-label="MARSA home"><span className="brand-mark" aria-hidden>M</span>MARSA</Link>
      {can('shipment.create') && (
        <Link href="/shipments/new" className="button primary block"><Icon name="plus" />New shipment</Link>
      )}
      <div className="side-nav">
        {link('/today', 'Today', 'today', counts.today)}
        {link('/shipments', 'All shipments', 'box')}
        {link('/review', 'Review', 'eye', counts.review)}
        {link('/alerts', 'Alerts', 'bell', counts.alerts)}
        {link('/tracking', 'Tracking', 'ship')}
        {link('/help', 'Help', 'help')}
      </div>
      {can('shipment.create') && !me?.user?.tour_hidden_at && (
        <div className="tour-box">
          <button className="tour-close" aria-label="Close this box" onClick={async () => {
            await apiFetch('/auth/tour', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: true }) });
            router.refresh();
          }}><Icon name="x" size={18} /></button>
          <b>New here?</b>
          <span>A short walk-through shows you how to add a shipment and what MARSA checks.</span>
          <Link href="/guided" className="button" onClick={() => apiFetch('/auth/onboarding', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ done: false }) })}>Take the 2-minute tour</Link>
        </div>
      )}
      {me && <UserMenu me={me} lang={lang} />}
    </nav>
  );
}

function UserMenu({ me, lang }: { me: Me; lang: 'en' | 'ar' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  async function signOut() {
    await apiFetch('/auth/sign-out', { method: 'POST' });
    router.push('/sign-in');
    router.refresh();
  }
  const name = me.user?.display_name ?? me.service ?? '';
  return (
    <div className="user-menu" ref={ref}>
      {open && (
        <div className="user-menu-list" role="menu">
          <Link role="menuitem" href="/account" onClick={() => setOpen(false)}>Account</Link>
          <Link role="menuitem" href="/settings" onClick={() => setOpen(false)}>Settings</Link>
          <button role="menuitem" onClick={() => {
            document.cookie = `lang=${lang === 'ar' ? 'en' : 'ar'}; path=/; max-age=31536000; samesite=lax`;
            setOpen(false);
            router.refresh();
          }}>{lang === 'ar' ? 'English' : 'العربية'}</button>
          {me.permissions.includes('team.manage') && <Link role="menuitem" href="/team" onClick={() => setOpen(false)}>Team and roles</Link>}
          {me.permissions.includes('audit.view') && <Link role="menuitem" href="/audit" onClick={() => setOpen(false)}>Audit log</Link>}
          <button role="menuitem" onClick={signOut}>Sign out</button>
        </div>
      )}
      <button className="user-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
        <span className="who"><b>{name}</b><span>{me.user ? ROLE_NAME[me.user.role] : 'Service login'}</span></span>
      </button>
    </div>
  );
}
