import { ResetPasswordForm } from '@/components/features/auth/ResetPasswordForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** The page the emailed link opens (public: the token is the secret). It shows the form without asking the server whether the link is good, so it says nothing about any address; the answer comes when the password is sent. */
export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <Card className="auth-card">
      <h1><T>Choose a new password</T></h1>
      <p className="secondary" style={{ margin: 0 }}><T>Use at least 10 characters. If you use two-step sign-in, it stays on: you will still be asked for your code.</T></p>
      <ResetPasswordForm token={token} />
    </Card>
  );
}
