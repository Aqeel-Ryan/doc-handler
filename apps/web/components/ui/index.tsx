import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/Icon';

export { Icon, type IconName } from '@/components/ui/Icon';

/** Status is always icon + word + colour, never colour alone. */
export type Tone = 'need' | 'wait' | 'ok' | 'neutral';
const TONE_ICON: Record<Tone, IconName> = { need: 'alert', wait: 'clock', ok: 'check', neutral: 'info' };

type ButtonProps = { variant?: 'primary' | 'secondary' | 'link' | 'danger'; block?: boolean; icon?: IconName; children: ReactNode };

function cls(variant: ButtonProps['variant'], block?: boolean) {
  return ['button', variant === 'primary' ? 'primary' : variant === 'link' ? 'link' : variant === 'danger' ? 'danger' : '', block ? 'block' : ''].filter(Boolean).join(' ');
}

export function Button({ variant = 'secondary', block, icon, children, ...rest }: ButtonProps & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={cls(variant, block)} type="button" {...rest}>{icon && <Icon name={icon} />}{children}</button>;
}

export function ButtonLink({ variant = 'secondary', block, icon, children, href, ...rest }: ButtonProps & { href: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return <Link href={href} className={cls(variant, block)} {...rest}>{icon && <Icon name={icon} />}{children}</Link>;
}

export function Card({ children, className = '', as: As = 'div', ...rest }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'article' | 'li' } & React.HTMLAttributes<HTMLElement>) {
  return <As className={`card ${className}`} {...rest}>{children}</As>;
}

export function StatusPill({ tone, children, large, icon }: { tone: Tone; children: ReactNode; large?: boolean; icon?: IconName }) {
  return <span className={`status-pill ${tone} ${large ? 'large' : ''}`}><Icon name={icon ?? TONE_ICON[tone]} size={16} />{children}</span>;
}

export function Chip({ children }: { children: ReactNode }) {
  return <span className="chip">{children}</span>;
}

export function IconDisc({ tone, icon }: { tone: Tone | 'accent'; icon: IconName }) {
  return <span className={`icon-disc ${tone}`}><Icon name={icon} /></span>;
}

export function SectionHeader({ title, id, action }: { title: string; id?: string; action?: ReactNode }) {
  return <div className="section-header"><h2 id={id}>{title}</h2>{action}</div>;
}

export function WaitingRow({ title, text, href, linkLabel }: { title: string; text: string; href: string; linkLabel: string }) {
  return (
    <Card as="li" className="waiting-row">
      <IconDisc tone="wait" icon="clock" />
      <div><b>{title}</b><p>{text}</p></div>
      <Link href={href}>{linkLabel}</Link>
    </Card>
  );
}

export function SearchInput({ defaultValue = '', placeholder = 'Find a shipment or customer', action = '/shipments', hidden = {} }: { defaultValue?: string; placeholder?: string; action?: string; hidden?: Record<string, string> }) {
  return (
    <form className="search" role="search" action={action}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Icon name="search" size={18} />
      <label className="visually-hidden" htmlFor="search-q">{placeholder}</label>
      <input id="search-q" name="q" type="search" defaultValue={defaultValue} placeholder={placeholder} autoComplete="off" />
    </form>
  );
}

export function EmptyState({ title, children, icon = 'check' }: { title: string; children?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty-state">
      <IconDisc tone="neutral" icon={icon} />
      <b>{title}</b>
      {children}
    </div>
  );
}

/** Technical values (timings, confidence, ids) stay reachable here instead of on the main surface. */
export function Details({ children, label = 'Details' }: { children: ReactNode; label?: string }) {
  return <details className="disclosure"><summary>{label}</summary>{children}</details>;
}
