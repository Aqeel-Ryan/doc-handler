import { ForgotForm } from '@/components/features/auth/ForgotForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

export default function ForgotPasswordPage() {
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
      <div>
        <div className="eyebrow"><T>Forgot password</T></div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}><T>Choose a new password</T></h2>
      </div>
      <p style={{ margin: 0 }}><T>Enter the email address of your account. We will email you a link.</T></p>
      <ForgotForm />
    </Card>
  );
}
