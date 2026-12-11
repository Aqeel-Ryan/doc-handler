'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, forgetCsrf, json } from '@/lib/client';
import type { Me } from '@/lib/types';
import { homeFor, readsMail, ROLE_NAME, seesRfqs, worksRfqs } from '@/lib/roles';
import { Icon, type IconName } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { T, TD, useTr, useTrD } from '@/components/T';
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
/** What the Owner reads and sets: policy, the markup and tariff pages, the customers' standing terms, the business half of the audit log. The Owner has no RFQ, partner or rate-sheet pages. */
const OWNER_ITEMS: NavItem[] = [
  { href: '/reports', label: uiText('Reports'), icon: 'inbox' },
  { href: '/policy', label: uiText('Policy'), icon: 'settings' },
  { href: '/customers', label: uiText('Customers'), icon: 'users' },
  { href: '/margin-rules', label: uiText('Markup rules'), icon: 'coins' },
  { href: '/destination-tariff', label: uiText('Destination tariff'), icon: 'percent' },
  { href: '/settings/email-templates', label: uiText('Email templates'), icon: 'mail' },
  { href: '/settings/protection', label: uiText('Partner protection document'), icon: 'file' },
  { href: '/settings/sanctions', label: uiText('Sanctions reviewers'), icon: 'shield' },
  { href: '/audit', label: uiText('Audit log'), icon: 'history' },
];
/** What the Admin sets up: people, mailboxes (the list, never the mail), domains, integrations, security, caps, the sanctions list files, the security half of the audit log. */
const ADMIN_ITEMS: NavItem[] = [
  { href: '/team', label: uiText('Team'), icon: 'users' },
  { href: '/mailboxes', label: uiText('Mailboxes'), icon: 'mail' },
  { href: '/system/domains', label: uiText('Domains'), icon: 'anchor' },
  { href: '/system/integrations', label: uiText('Integrations'), icon: 'table' },
  { href: '/system/whatsapp', label: uiText('WhatsApp'), icon: 'send' },
  { href: '/system/security', label: uiText('Security'), icon: 'shield' },
  { href: '/system/caps', label: uiText('Caps'), icon: 'percent' },
  { href: '/system/protection', label: uiText('Partner protection document'), icon: 'file' },
  { href: '/settings/sanctions', label: uiText('Sanctions lists'), icon: 'shield' },
  { href: '/audit', label: uiText('Audit log'), icon: 'history' },
];
/** A coordinator's own settings: the place aliases, their mailbox, the sanctions status. */
const WORK_SETTINGS: NavItem[] = [
  { href: '/settings', label: uiText('Place aliases'), icon: 'settings' },
  { href: '/mailboxes', label: uiText('Mailboxes'), icon: 'mail' },
  { href: '/account/footer', label: uiText('My footer'), icon: 'mail' },
];

/**
 * The rail. The primary action first (+ New RFQ), then the Inbox (the coordinator's home) and RFQs (the board), then two groups that remember on this device whether they were open (Records, Settings), then the person.
 * The badge shows only when something needs a person, never a plain count. Under 900px the rail is a top bar with a Menu button.
 */
const MARSA_WORDMARK = 'marsa';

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
  const u = me.user;
  const works = worksRfqs(u), sees = seesRfqs(u);
  // each role gets its own rail: a coordinator (and an Owner marked also a coordinator) the RFQ work; a manager the read-only list and the archive; the Owner policy and reports; the Admin set-up
  const groups: Array<{ id: string; name: string; items: NavItem[] }> = [];
  if (works) groups.push({ id: 'records', name: tr('Records'), items: RECORDS }, { id: 'settings', name: tr('Settings'), items: WORK_SETTINGS });
  else if (u.role === 'manager') groups.push({ id: 'records', name: tr('Records'), items: RECORDS.filter((r) => r.href === '/archive') });
  if (u.role === 'owner') groups.push({ id: 'policy', name: tr('Policy'), items: OWNER_ITEMS });
  if (u.role === 'admin') groups.push({ id: 'setup', name: tr('Set-up'), items: ADMIN_ITEMS });
  return (
    <nav className="sidebar" aria-label={tr('Main')} data-open={menu ? '' : undefined}>
      <div className="side-top">
        <Link href={homeFor(me.user)} className="brand-row" aria-label={tr('MARSA Spot home')}>
          <BrandMark />
          <span className="brand-name"><span className="marsa-wordmark">{MARSA_WORDMARK}</span><small><T>SPOT</T></small></span>
        </Link>
        <AlertBell initial={alerts} />
        <button type="button" className="side-toggle" aria-expanded={menu} aria-controls="side-body" onClick={() => setMenu(!menu)}>
          <Icon name="menu" size={20} /><T>Menu</T>
        </button>
      </div>
      <div className="side-body" id="side-body">
        {works && <Link href="/rfqs/new" className="button primary block"><Icon name="plus" /><T>New RFQ</T></Link>}
        {/* the RFQ board is gone (decisions 60 and 63): RFQ work is in the inbox's pane and its smart folders; a manager (no inbox) has the approvals page */}
        {sees && <div className="side-nav" data-testid="side-main">{readsMail(u) ? <>{link({ href: '/inbox', label: uiText('Inbox'), icon: 'mail' }, badge)}{link({ href: '/rfqs', label: uiText('RFQs'), icon: 'fileText' })}</> : link({ href: '/approvals', label: uiText('Approvals'), icon: 'clipboardCheck' }, badge)}</div>}
        <div className="side-footer">
          {groups.map((g) => <NavGroup key={g.id} id={g.id} name={g.name} startOpen={g.items.some((r) => here(r.href)) || !sees}>{g.items.map((r) => link(r))}</NavGroup>)}
          <UserMenu me={me} lang={lang} />
        </div>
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
  const trd = useTrD();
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
        <span className="who"><b dir="auto">{name}</b><span>{trd(ROLE_NAME[me.user.role])}{me.user.alsoCoordinator ? ` · ${tr('Coordinator')}` : ''}</span></span>
      </button>
    </div>
  );
}
