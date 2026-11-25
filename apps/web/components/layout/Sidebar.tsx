'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { DEPARTMENT_NAME, ROLE_NAME } from '@/lib/roles';
import type { Me } from '@/lib/types';
import { Icon, type IconName } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { T, useTr, TD } from '@/components/T';


/** Module links that are not already a link of their own, and the departments whose daily work they are. */
const MODULE_NAV: Record<string, { label: string; depts: string[]; icon: IconName }> = {
  inbox: { label: uiText('Inbox'), depts: ['sales', 'documentation', 'operations'], icon: 'inbox' },
  bookings: { label: uiText('Bookings'), depts: ['operations', 'transport'], icon: 'calendarCheck' },
  quotes: { label: uiText('Quotes'), depts: ['sales'], icon: 'tag' },
  customs: { label: uiText('Customs'), depts: ['customs'], icon: 'shield' },
  invoices: { label: uiText('Invoices'), depts: ['accounts'], icon: 'receipt' },
};

/**
 * The sidebar. Daily work at the top (Inbox, Tasks, Jobs, and what the person's department works every day); everything occasional in one collapsed "Records" group that remembers whether it was open;
 * settings and admin at the bottom for the Owner and Managers. A badge shows only where something needs the person's action (Tasks), never a plain count.
 */
export function Sidebar({ me, counts, lang }: { me: Me | null; counts: { today: number; review: number; alerts: number; jobs?: number; tasks?: number; bookingRequests?: boolean }; lang: 'en' | 'ar' }) {
  const tr = useTr();
  const path = usePathname();
  const router = useRouter();
  const can = (p: string) => !!me?.permissions.includes(p);
  // Only the modules the company has; the server refuses the rest anyway.
  const has = (m: string) => !me || me.modules.includes(m);
  const depts = me?.departments ?? [];
  // Everything is shown only to someone who sees all six functions (Owner, Manager, Viewer, or a department that covers every function).
  const seesAllDepartments = depts.length >= 6;
  const inDept = (...d: string[]) => seesAllDepartments || d.some((x) => depts.includes(x));
  const fileWork = inDept('documentation', 'operations', 'customs');
  const isAdmin = me?.user?.role === 'owner' || me?.user?.role === 'manager';
  const link = (href: string, label: string, icon: IconName, count?: number) => {
    const current = href === '/shipments' ? path === '/shipments' || path.startsWith('/shipments/') : path.startsWith(href.split('?')[0]!);
    return (
      <Link href={href} className="side-link" aria-current={current ? 'page' : undefined}>
        <Icon name={icon} />
        <span><TD>{label}</TD></span>
        {count ? <span className="badge" aria-label={`${count} ${tr('need action')}`}>{count}</span> : null}
      </Link>
    );
  };
  const moduleLink = (m: string) => (me?.modules ?? []).includes(m) && can('shipment.view') && inDept(...MODULE_NAV[m]!.depts) ? link(m === 'inbox' ? '/inbox' : `/modules/${m}`, MODULE_NAV[m]!.label, MODULE_NAV[m]!.icon) : null;

  // Daily work: what this person's department does every day.
  const main = [
    moduleLink('inbox'),
    can('shipment.view') && link('/tasks', tr('Tasks'), 'clipboardCheck', counts.tasks),
    can('job.view') && link('/jobs', seesAllDepartments ? uiText('All jobs') : uiText('My jobs'), 'briefcase'),
    moduleLink('quotes'),
    inDept('operations', 'transport') && has('tracking') && link('/tracking', tr('Tracking'), 'mapPin'),
    moduleLink('customs'),
    moduleLink('invoices'),
  ].filter(Boolean);

  // Records: looked up now and then. Settings: set up once, for the Owner and Managers (anyone else who is allowed to use one finds it in Records).
  const records: Array<[string, string, IconName]> = [];
  const settings: Array<[string, string, IconName]> = [];
  const rec = (show: boolean, href: string, label: string, icon: IconName = 'file') => { if (show) records.push([href, label, icon]); };
  const admin = (show: boolean, href: string, label: string, icon: IconName = 'file') => { if (show) (isAdmin ? settings : records).push([href, label, icon]); };
  rec(fileWork && has('documents'), '/shipments', tr('Shipment files'), 'folder');
  rec(counts.bookingRequests === true && has('bookings') && inDept('operations', 'transport'), '/modules/bookings', tr('Booking requests'), 'calendarCheck');
  rec((inDept('sales') || can('client.manage')) && has('quotes'), '/clients', tr('Customers'), 'users');
  rec(inDept('sales') && can('rates.import') && has('quotes'), '/rates', tr('Rate sheets'), 'table');
  rec(inDept('sales') && can('partner.manage') && has('quotes'), '/partners', tr('Freight partners'), 'anchor');
  rec(inDept('sales') && can('partner.manage') && has('customs'), '/tariff', tr('Destination tariff'), 'percent');
  rec(inDept('transport') && can('partner.manage') && has('bookings'), '/hauliers', tr('Hauliers'), 'truck');
  rec((inDept('sales') || can('margin.manage')) && has('quotes'), '/quotes/archive', tr('Quote archive'), 'archive');
  rec(has('customs') && (can('customs.rules') || inDept('customs')), '/customs-rules', tr('Customs rules'), 'scale');
  rec(has('customs') && (can('sanctions.manage') || can('sanctions.release') || inDept('customs')), '/sanctions', tr('Sanctions'), 'ban');
  rec(inDept('accounts') && has('invoices'), '/receivables', tr('Receivables'), 'wallet');
  rec((inDept('accounts') || can('margin.manage')) && has('invoices'), '/invoices', tr('Supplier invoices'), 'fileText');
  rec(fileWork && has('documents'), '/shipments?archived=1', tr('Documents archive'), 'archive');
  rec(has('insights') && (seesAllDepartments || me?.user?.role === 'sales_manager'), '/insights', tr('Reports'), 'chart');
  admin(inDept('sales') && can('margin.view') && can('margin.manage') && has('quotes'), '/margin-rules', tr('Margin rules'), 'coins');
  admin(inDept('sales') && can('rates.import') && has('quotes'), '/settings/air', tr('Air freight settings'), 'plane');
  admin(can('team.manage') && has('quotes'), '/settings/branding', tr('Quotation branding'), 'palette');
  admin(me?.user?.role === 'owner' || me?.user?.role === 'manager', '/expected-documents', tr('Expected documents'), 'fileCheck');
  admin(me?.user?.role === 'owner' || me?.user?.role === 'manager' || me?.user?.role === 'finance' || inDept('accounts'), '/billing', tr('Plan and usage'), 'card');
  admin(can('team.manage') || isAdmin, '/settings', tr('Settings'), 'settings');
  admin(isAdmin, '/start', tr('Get started'), 'flag');
  admin(!!me?.demo && isAdmin, '/demo', tr('Demo scenarios'), 'play');
  const list = (rows: Array<[string, string, IconName]>) => rows.map(([href, label, icon]) => <Fragment key={href}>{link(href, label, icon)}</Fragment>);
  const inside = (rows: Array<[string, string, IconName]>) => rows.some(([href]) => path.startsWith(href.split('?')[0]!) && !(href.includes('?') && !path.includes('archived')) );
  return (
    <nav className="sidebar" aria-label={tr('Main')}>
      <Link href="/today" className="brand-row" aria-label={tr('MARSA home')}><span className="brand-mark" aria-hidden>M</span><T>MARSA</T></Link>
      {can('job.create') && inDept('sales') && has('quotes') ? (
        <Link href="/jobs/new" className="button primary block"><Icon name="plus" /><T>New enquiry</T></Link>
      ) : can('shipment.create') && fileWork && has('documents') ? (
        <Link href="/shipments/new" className="button primary block"><Icon name="plus" /><T>New shipment</T></Link>
      ) : null}
      {me?.user && !seesAllDepartments && depts.length > 0 && <div className="dept-label">{me.user.department_name ?? <TD>{DEPARTMENT_NAME[depts[0]!]}</TD>}</div>}
      <div className="side-nav" data-testid="side-main">
        {main.map((x, i) => <Fragment key={i}>{x}</Fragment>)}
      </div>
      {records.length > 0 && <NavGroup id="records" name={tr('Records')} startOpen={inside(records)}>{list(records)}</NavGroup>}
      {settings.length > 0 && <NavGroup id="settings" name={tr('Settings')} startOpen={inside(settings)}>{list(settings)}</NavGroup>}
      <div className="side-foot">
        {link('/help', tr('Help'), 'lifebuoy')}
      </div>
      {can('shipment.create') && fileWork && !me?.user?.tour_hidden_at && (
        <div className="tour-box">
          <button className="tour-close" aria-label={tr('Close this box')} onClick={async () => {
            await apiFetch('/auth/tour', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: true }) });
            router.refresh();
          }}><Icon name="x" size={18} /></button>
          <b><T>New here?</T></b>
          <span><T>A short walk-through shows you how to add a shipment and what MARSA checks.</T></span>
          <Link href="/guided" className="button" onClick={() => apiFetch('/auth/onboarding', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ done: false }) })}><T>Take the 2-minute tour</T></Link>
        </div>
      )}
      {me && <UserMenu me={me} lang={lang} />}
    </nav>
  );
}

/** A collapsible group of sidebar links: a real button (Enter and Space toggle it). Closed to start with unless the current page is inside it; what the person chooses is remembered on this device. */
function NavGroup({ id, name, startOpen, children }: { id: string; name: string; startOpen: boolean; children: React.ReactNode }) {
  const key = `marsa.nav.${id}`;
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
    router.push('/sign-in');
    router.refresh();
  }
  const name = me.user?.display_name ?? me.service ?? '';
  return (
    <div className="user-menu" ref={ref}>
      {open && (
        <div className="user-menu-list" role="menu">
          <Link role="menuitem" href="/account" onClick={() => setOpen(false)}><T>Account</T></Link>
          <Link role="menuitem" href="/settings" onClick={() => setOpen(false)}><T>Settings</T></Link>
          <button role="menuitem" onClick={() => {
            const next = lang === 'ar' ? 'en' : 'ar';
            document.cookie = `lang=${next}; path=/; max-age=31536000; samesite=lax`;
            // Saved on the person too, so the alerts, digests and notice emails written for them follow it (D-64); the screen does not wait for it.
            void apiFetch('/me/language', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: next }) }).catch(() => undefined);
            setOpen(false);
            router.refresh();
          }}>{lang === 'ar' ? tr('English') : tr('العربية')}</button>
          {me.permissions.includes('team.manage') && <Link role="menuitem" href="/team" onClick={() => setOpen(false)}><T>Team and roles</T></Link>}
          {me.permissions.includes('audit.view') && <Link role="menuitem" href="/audit" onClick={() => setOpen(false)}><T>Audit log</T></Link>}
          <button role="menuitem" onClick={signOut}><T>Sign out</T></button>
        </div>
      )}
      <button className="user-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
        <span className="who"><b>{name}</b><span>{me.user ? <TD>{ROLE_NAME[me.user.role]}</TD> : tr('Service login')}</span></span>
      </button>
    </div>
  );
}
