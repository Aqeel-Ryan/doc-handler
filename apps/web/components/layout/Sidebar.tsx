'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { DEPARTMENT_NAME, ROLE_NAME } from '@/lib/roles';
import type { Me } from '@/lib/types';
import { Icon, type IconName } from '@/components/ui';


const MODULE_NAV: Record<string, string> = { inbox: 'Inbox', documents: 'Documents', bookings: 'Bookings', quotes: 'Quotes', customs: 'Customs', tracking: 'Track and trace', invoices: 'Invoices' };

/** White sidebar: brand, New shipment, Today, Review, All shipments, Help, the tour box and the user menu. */
export function Sidebar({ me, counts, lang }: { me: Me | null; counts: { today: number; review: number; alerts: number; jobs?: number }; lang: 'en' | 'ar' }) {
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
        <span>{label}</span>
        {count ? <span className="badge" aria-label={`${count} ${label === 'Alerts' ? 'unread' : 'waiting'}`}>{count}</span> : null}
      </Link>
    );
  };
  return (
    <nav className="sidebar" aria-label="Main">
      <Link href="/today" className="brand-row" aria-label="MARSA home"><span className="brand-mark" aria-hidden>M</span>MARSA</Link>
      {can('job.create') && inDept('sales') && has('quotes') ? (
        <Link href="/jobs/new" className="button primary block"><Icon name="plus" />New enquiry</Link>
      ) : can('shipment.create') && fileWork && has('documents') ? (
        <Link href="/shipments/new" className="button primary block"><Icon name="plus" />New shipment</Link>
      ) : null}
      {me?.user && !seesAllDepartments && depts.length > 0 && <div className="small muted" style={{ paddingInline: 12 }}>{me.user.department_name ?? DEPARTMENT_NAME[depts[0]!]}</div>}
      <div className="side-nav">
        {can('shipment.view') && link('/tasks', 'Tasks', 'today')}
        {can('shipment.view') && (me?.modules ?? []).filter((m) => m in MODULE_NAV).map((m) => <Fragment key={m}>{link(`/modules/${m}`, MODULE_NAV[m]!, 'box')}</Fragment>)}
        {can('job.view') && link('/jobs', seesAllDepartments ? 'All jobs' : 'My jobs', 'users', counts.jobs)}
        {fileWork && link('/today', 'Today', 'today', counts.today)}
        {fileWork && link('/shipments', 'Shipment files', 'box')}
        {fileWork && has('documents') && link('/review', 'Review', 'eye', counts.review)}
        {(fileWork || counts.alerts > 0) && link('/alerts', 'Alerts', 'bell', counts.alerts)}
        {inDept('operations', 'transport') && has('tracking') && link('/tracking', 'Tracking', 'ship')}
        {inDept('sales') && can('partner.manage') && has('quotes') && link('/partners', 'Freight partners', 'ship')}
        {inDept('sales') && can('partner.manage') && has('customs') && link('/tariff', 'Destination tariff', 'file')}
        {has('customs') && (can('sanctions.manage') || can('sanctions.release') || inDept('customs')) && link('/sanctions', 'Sanctions', 'eye')}
        {inDept('sales') && can('rates.import') && has('quotes') && link('/rates', 'Rate sheets', 'file')}
        {inDept('sales') && can('margin.view') && can('margin.manage') && has('quotes') && link('/margin-rules', 'Margin rules', 'file')}
        {(inDept('sales') || can('margin.manage')) && has('quotes') && link('/quotes/archive', 'Quote archive', 'file')}
        {inDept('sales') && can('rates.import') && has('quotes') && link('/settings/air', 'Air freight settings', 'file')}
        {can('team.manage') && has('quotes') && link('/settings/branding', 'Quotation branding', 'file')}
        {has('customs') && (can('customs.rules') || inDept('customs')) && link('/customs-rules', 'Customs rules', 'file')}
        {inDept('transport') && can('partner.manage') && has('bookings') && link('/hauliers', 'Hauliers', 'ship')}
        {inDept('accounts') && has('invoices') && link('/receivables', 'Receivables', 'file')}
        {(inDept('accounts') || can('margin.manage')) && has('invoices') && link('/invoices', 'Supplier invoices', 'file')}
        {has('insights') && link('/insights', 'Insights', 'eye')}
        {(me?.user?.role === 'owner' || me?.user?.role === 'manager') && link('/start', 'Get started', 'help')}
        {me?.demo && (me?.user?.role === 'owner' || me?.user?.role === 'manager') && link('/demo', 'Demo scenarios', 'help')}
        {(me?.user?.role === 'owner' || me?.user?.role === 'manager') && has('documents') && link('/expected-documents', 'Expected documents', 'file')}
        {link('/alex', 'Alex', 'help')}
        {(me?.user?.role === 'owner' || me?.user?.role === 'manager' || me?.user?.role === 'finance' || inDept('accounts')) && link('/billing', 'Plan and usage', 'file')}
        {link('/help', 'Help', 'help')}
      </div>
      {can('shipment.create') && fileWork && !me?.user?.tour_hidden_at && (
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
