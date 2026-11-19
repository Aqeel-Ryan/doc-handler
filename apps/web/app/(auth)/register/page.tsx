import Link from 'next/link';
import { RegisterForm } from '@/components/features/auth/RegisterForm';
import { Card } from '@/components/ui';

export default function RegisterPage() {
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 440px)' }}>
      <div>
        <div className="eyebrow">New company</div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>Set up your company</h2>
        <p className="secondary" style={{ margin: '6px 0 0' }}>You become the Owner. Next you choose how your company is organised into departments, then invite your team.</p>
      </div>
      <RegisterForm />
      <p className="small muted" style={{ margin: 0, textAlign: 'center' }}>Already registered? <Link href="/sign-in" className="task-link">Sign in</Link></p>
    </Card>
  );
}
