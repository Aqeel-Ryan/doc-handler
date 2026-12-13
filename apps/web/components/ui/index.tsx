import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/Icon';
import { InfoTip } from '@/components/ui/Notice';

export { Icon, type IconName } from '@/components/ui/Icon';
export { Segmented } from '@/components/ui/Segmented';

/** Status is always icon + word + colour, never colour alone. amber = the coordinator has something to do, blue = waiting on someone else, green = done, grey = not yet. */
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

/** A page title with an optional one-sentence lead and an action on the trailing side. */
export function PageHead({ title, lead, tip, tipTestId, action }: { title: ReactNode; lead?: ReactNode; /** the long part of the lead, behind a small info mark */ tip?: ReactNode; tipTestId?: string; action?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{lead && <p className="lead">{lead}{tip && <> <InfoTip testId={tipTestId}>{tip}</InfoTip></>}</p>}</div>
      {action}
    </div>
  );
}

export function SectionHeader({ title, id, action }: { title: ReactNode; id?: string; action?: ReactNode }) {
  return <div className="section-header"><h2 id={id}>{title}</h2>{action}</div>;
}

/** A banner row: amber when someone has something to do, blue when waiting, green when done. Rendered only by callers that have something to say (hidden at zero). */
export function Banner({ tone, icon, children, action }: { tone: Tone; icon?: IconName; children: ReactNode; action?: ReactNode }) {
  return <div className={`banner-row ${tone}`} role={tone === 'need' ? 'status' : undefined}><Icon name={icon ?? TONE_ICON[tone]} />{children}{action}</div>;
}

/** One step of how an RFQ moves. The coloured edge is never the only signal: the pill carries the icon and the word. */
export function StepCard({ n, title, tone, state }: { n: number; title: ReactNode; tone: Tone; state: ReactNode }) {
  return (
    <li className={`card step-card ${tone}`}>
      <span className="step-n">{n}</span>
      <b>{title}</b>
      <StatusPill tone={tone}>{state}</StatusPill>
    </li>
  );
}

export function EmptyState({ title, children, icon = 'check' }: { title: ReactNode; children?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty-state">
      <IconDisc tone="neutral" icon={icon} />
      <b>{title}</b>
      {children}
    </div>
  );
}

/** A one-sentence page for a thing that arrives in a later round. */
export function ComingPage({ title, sentence }: { title: ReactNode; sentence: ReactNode }) {
  return (
    <div className="page narrow">
      <PageHead title={title} />
      <Card className="card-pad"><p style={{ margin: 0 }}>{sentence}</p></Card>
    </div>
  );
}

/** Customer names, references and ports stay Latin: `dir="auto"` lets the browser lay each one out on its own. */
export function Latin({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span dir="auto" className={`latin ${className}`}>{children}</span>;
}
