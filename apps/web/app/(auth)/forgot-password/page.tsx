import Link from 'next/link';
import { publicApi } from '@/lib/api';
import { DevResetForm } from '@/components/features/auth/DevResetForm';
import { Card, Icon } from '@/components/ui';

/**
 * Test builds only: sets a new password from any device, with no email check. Works only while
 * ALLOW_DEV_PASSWORD_RESET is on (never in production) and every use is audited. On the pre-deploy checklist.
 */
export default async function ForgotPasswordPage() {
  const cfg = await publicApi<{ devReset: boolean } | null>('/auth/config').catch(() => ({ status: 0, body: null }));
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
      <div>
        <div className="eyebrow">Forgot password</div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>Set a new password</h2>
      </div>
      {cfg.body?.devReset ? (
        <>
          <p className="banner dev" role="note" style={{ margin: 0, borderRadius: 12 }}><Icon name="alert" />Development only: this page does not check who you are. It is switched off before customers use MARSA.</p>
          <DevResetForm />
        </>
      ) : (
        <>
          <p style={{ margin: 0 }}>Ask the person who runs your MARSA account to help you get back in.</p>
          <p style={{ margin: 0 }}><Link href="/sign-in">Back to sign in</Link></p>
        </>
      )}
    </Card>
  );
}
