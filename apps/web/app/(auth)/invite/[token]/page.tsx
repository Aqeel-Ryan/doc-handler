import Link from 'next/link';
import { publicApi, getTr } from '@/lib/api';
import { AcceptInviteForm } from '@/components/features/auth/AcceptInviteForm';
import { Card, Icon } from '@/components/ui';
import { T } from '@/components/T';

interface Invite { email: string; role: string; role_label: string; role_description: string; tenant: string; department: string | null; department_label: string | null; department_owns: string | null; message?: string }

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const tr = await getTr();
  const { token } = await params;
  const r = await publicApi<Invite>(`/auth/invite/${encodeURIComponent(token)}`);
  if (r.status !== 200 || !r.body) {
    return (
      <Card className="auth-card">
        <h2><T>This link does not work</T></h2>
        <p style={{ margin: 0 }}>{r.body?.message ?? tr('The invite link is not valid.')} <T>Ask the person who runs your MARSA account for a new link.</T></p>
        <Link href="/sign-in"><T>Go to sign in</T></Link>
      </Card>
    );
  }
  const i = r.body;
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 400px)' }}>
      <div>
        <div className="eyebrow"><T>First time, from an invite</T></div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}><T>Welcome to</T> {i.tenant}</h2>
        <p className="secondary" style={{ margin: '6px 0 0' }}><T>You are joining as</T> {i.email}.</p>
      </div>
      <div className="role-box">
        <span className="small"><T>Your role</T></span>
        <b style={{ fontSize: 17 }}>{i.role_label}</b>
        <span className="small">{i.role_description}</span>
        {i.department_label && <><span className="small" style={{ marginBlockStart: 8 }}><T>Your department</T></span><b style={{ fontSize: 17 }}>{i.department_label}</b><span className="small">{i.department_owns}</span></>}
      </div>
      <AcceptInviteForm token={token} />
      <p className="small muted" style={{ margin: 0, display: 'flex', gap: 8 }}><Icon name="help" size={18} /><T>A 2-minute tour starts on your first visit. You can skip it.</T></p>
    </Card>
  );
}
