import { ForgotForm } from '@/components/features/auth/ForgotForm';
import { Card } from '@/components/ui';

export default function ForgotPasswordPage() {
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
      <div>
        <div className="eyebrow">Forgot password</div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>Choose a new password</h2>
      </div>
      <p style={{ margin: 0 }}>Enter the email address of your account. We will email you a link.</p>
      <ForgotForm />
    </Card>
  );
}
