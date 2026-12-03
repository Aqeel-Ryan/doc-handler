import Link from 'next/link';
import { publicApi } from '@/lib/api';
import { AcceptInviteForm } from '@/components/features/auth/AcceptInviteForm';
import { Card, Latin } from '@/components/ui';
import { T } from '@/components/T';

interface Invite { email: string; role: 'owner' | 'coordinator'; companyName: string }

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await publicApi<Invite>(`/invites/${encodeURIComponent(token)}`);
  if (r.status !== 200 || !r.body) {
    return (
      <Card className="auth-card">
        <h1><T>This link does not work</T></h1>
        <p style={{ margin: 0 }}><T>The invite link is not valid, or it has been used or has run out. Ask the person who runs your company account for a new link.</T></p>
        <Link href="/sign-in" className="task-link"><T>Go to sign in</T></Link>
      </Card>
    );
  }
  const i = r.body;
  return (
    <Card className="auth-card">
      <div>
        <div className="eyebrow"><T>You are invited</T></div>
        <h1 style={{ marginBlockStart: 4 }}><T>Join</T> <Latin>{i.companyName}</Latin></h1>
        <p className="secondary" style={{ margin: '6px 0 0' }}><T>You are joining as</T> <Latin>{i.email}</Latin>.</p>
      </div>
      <div className="role-box">
        <span className="small"><T>Your role</T></span>
        <b style={{ fontSize: 17 }}>{i.role === 'owner' ? <T>Owner</T> : <T>Coordinator</T>}</b>
        <span className="small">{i.role === 'owner' ? <T>The Owner sets up the company, the team and the mailboxes.</T> : <T>A coordinator works the RFQs: takes them, asks the partners, and sends the quotation.</T>}</span>
      </div>
      <AcceptInviteForm token={token} />
    </Card>
  );
}
