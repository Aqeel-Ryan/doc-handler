import { ForgotPasswordForm } from '@/components/features/auth/ForgotPasswordForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** "Forgot password" for every role (decision 75): public; it answers the same whether or not the address has an account. */
export default function ForgotPasswordPage() {
  return (
    <Card className="auth-card">
      <h1><T>Forgot your password?</T></h1>
      <p className="secondary" style={{ margin: 0 }}><T>Type your email address. If it has an account, we send a link to it to choose a new password.</T></p>
      <ForgotPasswordForm />
    </Card>
  );
}
