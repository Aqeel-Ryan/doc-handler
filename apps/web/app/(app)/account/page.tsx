import { api, me as getMe } from '@/lib/api';
import { Mailbox } from '@/components/features/account/Mailbox';
import type { MailStatus } from '@/lib/types';
import { PasswordChange, SignOutEverywhere } from '@/components/features/account/PasswordChange';
import { ROLE_NAME } from '@/lib/roles';
import { Card } from '@/components/ui';

export default async function AccountPage() {
  const me = await getMe();
  const u = me?.user;
  const mail = u ? await api<MailStatus>('/mail/status').catch(() => null) : null;
  return (
    <>
      <div className="page-head"><h1>Account</h1></div>
      <div className="stack" style={{ maxInlineSize: 640 }}>
        {u && (
          <Card className="card-pad">
            <h2 className="card-title">You</h2>
            <dl className="confirm-grid" style={{ marginBlockStart: 12 }}>
              <dt>Name</dt><dd>{u.display_name}</dd>
              <dt>Email</dt><dd>{u.email}</dd>
              <dt>Role</dt><dd>{ROLE_NAME[u.role]}</dd>
              <dt>Shipments</dt><dd>{u.shipment_scope === 'all' ? 'You see every shipment.' : 'You see the shipments you are on.'}</dd>
            </dl>
          </Card>
        )}
        {mail && (
          <Card className="card-pad" id="mailbox">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Your email</h2>
            <Mailbox s={mail} />
          </Card>
        )}
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Change password</h2>
          <PasswordChange />
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">Signed in elsewhere?</h2>
          <p className="secondary">Signs you out on every phone and computer, including this one.</p>
          <SignOutEverywhere />
        </Card>
      </div>
    </>
  );
}
