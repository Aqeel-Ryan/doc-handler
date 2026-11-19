import { ResetForm } from '@/components/features/auth/ResetForm';
import { Card } from '@/components/ui';

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
      <div>
        <div className="eyebrow">Reset password</div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>Choose a new password</h2>
      </div>
      <ResetForm token={token} />
    </Card>
  );
}
