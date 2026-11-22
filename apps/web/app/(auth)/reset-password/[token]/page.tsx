import { ResetForm } from '@/components/features/auth/ResetForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
      <div>
        <div className="eyebrow"><T>Reset password</T></div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}><T>Choose a new password</T></h2>
      </div>
      <ResetForm token={token} />
    </Card>
  );
}
