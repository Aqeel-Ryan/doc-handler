'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, forgetCsrf, json } from '@/lib/client';
import type { Me } from '@/lib/types';
import { Icon, type IconName } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { T, TD, useTr } from '@/components/T';
import { BrandMark } from '@/components/layout/BrandMark';
import { AlertBell } from '@/components/layout/AlertBell';

type NavItem = { href: string; label: string; icon: IconName };

/** Records: looked up now and then. Each is a page that says what it will hold; they fill in later rounds. */
const RECORDS: NavItem[] = [
  { href: '/customers', label: uiText('Customers'), icon: 'users' },
  { href: '/partners', label: uiText('Partners'), icon: 'anchor' },
  { href: '/rate-sheets', label: uiText('Rate sheets'), icon: 'table' },
  { href: '/exchange-rates', label: uiText('Exchange rates'), icon: 'coins' },
  { href: '/destination-tariff', label: uiText('Destination tariff'), icon: 'percent' },
  { href: '/margin-rules', label: uiText('Markup rules'), icon: 'coins' },
  { href: '/archive', label: uiText('Archive'), icon: 'archive' },
];

const SETTINGS: NavItem[] = [
  { href: '/settings', label: uiText('Settings'), icon: 'settings' },
  { href: '/team', label: uiText('Team'), icon: 'users' },
  { href: '/mailboxes', label: uiText('Mailboxes'), icon: 'mail' },
];
const AUDIT: NavItem = { href: '/audit', label: uiText('Audit log'), icon: 'history' };

/**
 * The rail. The primary action first (+ New RFQ), then RFQs (the home), then two groups that remember on this device whether they were open (Records, Settings), then the person.
 * The badge shows only when something needs a person, never a plain count. Under 900px the rail is a top bar with a Menu button.
 */
export function Sidebar({ me, badge, alerts = 0, lang }: { me: Me; badge: number; alerts?: number; lang: 'en' | 'ar' }) {
  const tr = useTr();
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  const here = (href: string) => path === href || path.startsWith(`${href}/`);
  const link = (it: NavItem, count?: number) => (
    <Link key={it.href} href={it.href} className="side-link" aria-current={here(it.href) ? 'page' : undefined}>
      <Icon name={it.icon} />
      <span><TD>{it.label}</TD></span>
      {count ? <span className="badge" aria-label={tr('{n} need action', { n: count })}>{count}</span> : null}
    </Link>
  );
  const settings = me.user.role === 'owner' ? [...SETTINGS, AUDIT] : SETTINGS;
  return (
    <nav className="sidebar" aria-label={tr('Main')} data-open={menu ? '' : undefined}>
      <div className="side-top">
        <Link href="/rfqs" className="brand-row" aria-label={tr('MARSA Spot home')}>
          <BrandMark />
          <span className="brand-name"><T>MARSA</T><small><T>SPOT</T></small></span>
        </Link>
        <AlertBell initial={alerts} />
        <button type="button" className="side-toggle" aria-expanded={menu} aria-controls="side-body" onClick={() => setMenu(!menu)}>
          <Icon name="menu" size={20} /><T>Menu</T>
        </button>
      </div>
      <div className="side-body" id="side-body">
        <Link href="/rfqs/new" className="button primary block"><Icon name="plus" /><T>New RFQ</T></Link>
        <div className="side-nav" data-testid="side-main">{link({ href: '/rfqs', label: uiText('RFQs'), icon: 'inbox' }, badge)}</div>
        <NavGroup id="records" name={tr('Records')} startOpen={RECORDS.some((r) => here(r.href))}>{RECORDS.map((r) => link(r))}</NavGroup>
        <NavGroup id="settings" name={tr('Settings')} startOpen={settings.some((r) => here(r.href))}>{settings.map((r) => link(r))}</NavGroup>
        <UserMenu me={me} lang={lang} />
      </div>
    </nav>
  );
}

/** A collapsible group of rail links: a real button (Enter and Space toggle it). Closed unless the current page is inside it; what the person chooses is remembered on this device. */
function NavGroup({ id, name, startOpen, children }: { id: string; name: string; startOpen: boolean; children: React.ReactNode }) {
  const key = `spot.nav.${id}`;
  const [open, setOpen] = useState(startOpen);
  useEffect(() => { try { const v = localStorage.getItem(key); if (v === '1') setOpen(true); else if (v === '0' && !startOpen) setOpen(false); } catch { /* storage blocked: the default stands */ } }, [key, startOpen]);
  const toggle = () => { const next = !open; setOpen(next); try { localStorage.setItem(key, next ? '1' : '0'); } catch { /* not saved */ } };
  return (
    <div className="side-group" data-open={open ? '' : undefined} data-testid={`group-${id}`}>
      <button type="button" className="side-group-head" aria-expanded={open} onClick={toggle}>{name}<Icon name="chevronDown" size={16} /></button>
      {open && <div className="side-nav">{children}</div>}
    </div>
  );
}

function UserMenu({ me, lang }: { me: Me; lang: 'en' | 'ar' }) {
  const tr = useTr();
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
    forgetCsrf();
    router.push('/sign-in');
    router.refresh();
  }
  const name = me.user.displayName;
  return (
    <div className="user-menu" ref={ref}>
      {open && (
        <div className="user-menu-list" role="menu">
          <Link role="menuitem" href="/account" onClick={() => setOpen(false)}><T>Account</T></Link>
          <button type="button" role="menuitem" data-testid="lang-toggle" onClick={() => {
            const next = lang === 'ar' ? 'en' : 'ar';
            document.cookie = `lang=${next}; path=/; max-age=31536000; samesite=lax`;
            // Saved on the person too, so what is written for them follows it; the screen does not wait for it.
            void apiFetch('/me', json('PATCH', { language: next })).catch(() => undefined);
            setOpen(false);
            router.refresh();
          }}>{lang === 'ar' ? tr('English') : tr('العربية')}</button>
          <button type="button" role="menuitem" onClick={signOut}><T>Sign out</T></button>
        </div>
      )}
      <button type="button" className="user-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="user-chip">
        <span className="avatar" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
        <span className="who"><b dir="auto">{name}</b><span>{me.user.role === 'owner' ? tr('Owner') : tr('Coordinator')}</span></span>
      </button>
    </div>
  );
}
