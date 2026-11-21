import { api, me as getMe, t as getT } from '@/lib/api';
import { NoticePrefs, type NoticeState } from '@/components/features/account/NoticePrefs';
import { Mailbox } from '@/components/features/account/Mailbox';
import type { MailStatus } from '@/lib/types';
import { PasswordChange, SignOutEverywhere } from '@/components/features/account/PasswordChange';
import { ROLE_NAME } from '@/lib/roles';
import { Card } from '@/components/ui';
import { Whatsapp, type WhatsappStatus } from '@/components/features/account/Whatsapp';
import { Telegram, type TelegramStatus } from '@/components/features/account/Telegram';
import { ConfirmEmail } from '@/components/features/account/ConfirmEmail';
import { DefaultModule } from '@/components/features/account/DefaultModule';
import { TwoStep, type MfaState } from '@/components/features/account/TwoStep';
import { CloseCompany, LeaveCompany } from '@/components/features/account/LeaveCompany';

export default async function AccountPage() {
  const me = await getMe();
  const u = me?.user;
  const mfa = u ? await api<MfaState>('/auth/mfa').catch(() => null) : null;
  const tg = u ? await api<TelegramStatus>('/telegram').catch(() => null) : null;
  const wa = u ? await api<WhatsappStatus>('/whatsapp').catch(() => null) : null;
  const mail = u ? await api<MailStatus>('/mail/status').catch(() => null) : null;
  const np = u ? await api<NoticeState>('/account/notices').catch(() => null) : null;
  const dict = await getT();
  const npt = Object.fromEntries(Object.entries(dict).filter(([k]) => /^np_/.test(k))) as Record<string, string>;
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
        {tg && (
          <Card className="card-pad" id="telegram">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Telegram</h2>
            <Telegram s={tg} />
          </Card>
        )}
        {np && (
          <Card className="card-pad" id="notices">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>{npt.np_title}</h2>
            <NoticePrefs s={np} t={npt} />
          </Card>
        )}
        {wa && (
          <Card className="card-pad" id="whatsapp">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>WhatsApp</h2>
            <Whatsapp s={wa} />
          </Card>
        )}
        {u && !u.email_verified_at && (
          <Card className="card-pad" id="confirm-email">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Confirm your email</h2>
            <ConfirmEmail />
          </Card>
        )}
        {me && me.modules.length > 1 && (
          <Card className="card-pad" id="landing">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Where you start</h2>
            <DefaultModule modules={me.modules} current={me.default_module ?? null} />
          </Card>
        )}
        {mfa && (
          <Card className="card-pad" id="two-step">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Two-step sign-in</h2>
            <TwoStep s={mfa} isOwner={u?.role === 'owner'} />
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
        {u && (
          <Card className="card-pad" id="leave">
            <h2 className="card-title">Delete my account</h2>
            <p className="secondary">Closes your account and signs you out everywhere. What you did stays in the company&apos;s records, and an Owner can bring you back.</p>
            <LeaveCompany onlyOwnerHint={u.role === 'owner'} />
          </Card>
        )}
        {u?.role === 'owner' && (
          <Card className="card-pad" id="close">
            <h2 className="card-title">Close the company</h2>
            <p className="secondary">Closes {me?.tenant.name} for everyone: all accounts are deactivated and nobody can sign in. The data is kept for 30 days in case this was a mistake, then permanently deleted. Contact the MARSA team within 30 days to reopen it.</p>
            <CloseCompany company={me!.tenant.name} />
          </Card>
        )}
      </div>
    </>
  );
}
