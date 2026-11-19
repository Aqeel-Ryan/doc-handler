import { VerifyEmail } from '@/components/features/auth/VerifyEmail';
import { Card } from '@/components/ui';

export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
      <div>
        <div className="eyebrow">Confirm your email</div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>One last step</h2>
      </div>
      <VerifyEmail token={token} />
    </Card>
  );
}
