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

/** White sidebar: brand, New shipment, Today, Review, All shipments, Help, the tour box and the user menu. */
export function Sidebar({ me, counts, lang }: { me: Me | null; counts: { today: number; review: number; alerts: number; jobs?: number }; lang: 'en' | 'ar' }) {
  const tr = useTr();
  const path = usePathname();
  const router = useRouter();
  const can = (p: string) => !!me?.permissions.includes(p);
  // Only the modules the company has; the server refuses the rest anyway.
  const has = (m: string) => !me || me.modules.includes(m);
  // Each department sees its own workflow. The shipment file (documents, review, alerts) belongs to Operations and Customs;
  // tracking to Operations and Transport. Owners and Managers see every department.
  const depts = me?.departments ?? [];
  // Everything is shown only to someone who sees all six functions (Owner, Manager, Viewer, or a department that covers every function).
  const seesAllDepartments = depts.length >= 6;
  const inDept = (...d: string[]) => seesAllDepartments || d.some((x) => depts.includes(x));
  const fileWork = inDept('documentation', 'operations', 'customs');
  const link = (href: string, label: string, icon: IconName, count?: number) => {
    const current = href === '/shipments' ? path === '/shipments' || path.startsWith('/shipments/') : path.startsWith(href);
    return (
      <Link href={href} className="side-link" aria-current={current ? 'page' : undefined}>
        <Icon name={icon} />
        <span><TD>{label}</TD></span>
        {count ? <span className="badge" aria-label={`${count} ${label === 'Alerts' ? 'unread' : 'waiting'}`}>{count}</span> : null}
      </Link>
    );
  };
  const moduleLink = (m: string) => (me?.modules ?? []).includes(m) && can('shipment.view') && inDept(...MODULE_NAV[m]!.depts) ? link(m === 'inbox' ? '/inbox' : `/modules/${m}`, MODULE_NAV[m]!.label, MODULE_NAV[m]!.icon) : null;
  const sanctions = has('customs') && (can('sanctions.manage') || can('sanctions.release') || inDept('customs')) ? link('/sanctions', tr('Sanctions'), 'ban') : null;
  const deptGroups: Array<{ name: string; items: React.ReactNode[]; open: boolean }> = [
    { name: tr('Sales'), items: [moduleLink('quotes')], open: false },
    { name: tr('Operations'), items: [
      moduleLink('bookings'),
      fileWork && link('/shipments', tr('Shipment files'), 'folder'),
      fileWork && has('documents') && link('/review', tr('Review'), 'eye', counts.review),
      inDept('operations', 'transport') && has('tracking') && link('/tracking', tr('Tracking'), 'mapPin'),
    ], open: false },
    { name: tr('Customs'), items: [moduleLink('customs'), sanctions], open: false },
    { name: tr('Accounts'), items: [
      moduleLink('invoices'),
      inDept('accounts') && has('invoices') && link('/receivables', tr('Receivables'), 'wallet'),
      (inDept('accounts') || can('margin.manage')) && has('invoices') && link('/invoices', tr('Supplier invoices'), 'fileText'),
    ], open: false },
  ].map((g) => {
    const items = g.items.filter(Boolean).map((x, i) => <Fragment key={`${g.name}-${i}`}>{x}</Fragment>);
    return { ...g, items, open: g.items.some((x) => x && typeof x === 'object' && 'props' in x && typeof (x as { props: { href?: string } }).props.href === 'string' && path.startsWith((x as { props: { href: string } }).props.href)) };
  });
  // Setup and rules: reached when needed, kept out of the daily list.
  const setupItems: Array<[string, string, IconName]> = [];
  const add = (show: boolean, href: string, label: string, icon: IconName = 'file') => { if (show) setupItems.push([href, label, icon]); };
  add(inDept('sales') && can('partner.manage') && has('quotes'), '/partners', tr('Freight partners'), 'anchor');
  add(inDept('sales') && can('partner.manage') && has('customs'), '/tariff', tr('Destination tariff'), 'percent');
  add(inDept('sales') && can('rates.import') && has('quotes'), '/rates', tr('Rate sheets'), 'table');
  add(inDept('sales') && can('margin.view') && can('margin.manage') && has('quotes'), '/margin-rules', tr('Margin rules'), 'coins');
  add((inDept('sales') || can('margin.manage')) && has('quotes'), '/quotes/archive', tr('Quote archive'), 'archive');
  add(inDept('sales') && can('rates.import') && has('quotes'), '/settings/air', tr('Air freight settings'), 'plane');
  add(can('team.manage') && has('quotes'), '/settings/branding', tr('Quotation branding'), 'palette');
  add(has('customs') && (can('customs.rules') || inDept('customs')), '/customs-rules', tr('Customs rules'), 'scale');
  add(inDept('transport') && can('partner.manage') && has('bookings'), '/hauliers', tr('Hauliers'), 'truck');
  add((me?.user?.role === 'owner' || me?.user?.role === 'manager') && has('documents'), '/expected-documents', tr('Expected documents'), 'fileCheck');
  add(me?.user?.role === 'owner' || me?.user?.role === 'manager', '/start', tr('Get started'), 'flag');
  add(!!me?.demo && (me?.user?.role === 'owner' || me?.user?.role === 'manager'), '/demo', tr('Demo scenarios'), 'play');
  add(me?.user?.role === 'owner' || me?.user?.role === 'manager' || me?.user?.role === 'finance' || inDept('accounts'), '/billing', tr('Plan and usage'), 'card');
  const setupLinks = setupItems.map(([href, label, icon]) => <Fragment key={href}>{link(href, label, icon)}</Fragment>);
  const setupOpen = setupItems.some(([href]) => path.startsWith(href));
  return (
    <nav className="sidebar" aria-label={tr('Main')}>
      <Link href="/today" className="brand-row" aria-label={tr('MARSA home')}><span className="brand-mark" aria-hidden>M</span><T>MARSA</T></Link>
      {can('job.create') && inDept('sales') && has('quotes') ? (
        <Link href="/jobs/new" className="button primary block"><Icon name="plus" /><T>New enquiry</T></Link>
      ) : can('shipment.create') && fileWork && has('documents') ? (
        <Link href="/shipments/new" className="button primary block"><Icon name="plus" /><T>New shipment</T></Link>
      ) : null}
      {me?.user && !seesAllDepartments && depts.length > 0 && <div className="dept-label">{me.user.department_name ?? <TD>{DEPARTMENT_NAME[depts[0]!]}</TD>}</div>}
      <div className="side-nav">
        {/* Daily work: only what this department does every day. */}
        {moduleLink('inbox')}
        {can('shipment.view') && link('/tasks', tr('Tasks'), 'clipboardCheck')}
        {can('job.view') && link('/jobs', seesAllDepartments ? uiText('All jobs') : uiText('My jobs'), 'briefcase', counts.jobs)}
        {fileWork && link('/today', tr('Today'), 'sun', counts.today)}
        {(fileWork || counts.alerts > 0) && link('/alerts', tr('Alerts'), 'bell', counts.alerts)}
        {has('insights') && (seesAllDepartments || me?.user?.role === 'sales_manager') && link('/insights', tr('Insights'), 'chart')}
        {!seesAllDepartments && deptGroups.flatMap((g) => g.items)}
      </div>
      {/* Someone who sees every department gets one collapsible group per department instead of one long list. */}
      {seesAllDepartments && deptGroups.filter((g) => g.items.length > 0).map((g) => (
        <NavGroup key={g.name} name={g.name} startOpen={g.open}>{g.items}</NavGroup>
      ))}
      {setupLinks.length > 0 && (
        <NavGroup name={tr('Setup')} startOpen={setupOpen}>{setupLinks}</NavGroup>
      )}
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

/** A collapsible group of sidebar links: a real button (Enter and Space toggle it), open to start with when the current page is inside it. */
function NavGroup({ name, startOpen, children }: { name: string; startOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="side-group" data-open={open ? '' : undefined}>
      <button type="button" className="side-group-head" aria-expanded={open} onClick={() => setOpen(!open)}>{name}<Icon name="chevronDown" size={16} /></button>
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
