import Link from 'next/link';
import { RegisterForm } from '@/components/features/auth/RegisterForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

export default function RegisterPage() {
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 440px)' }}>
      <div>
        <div className="eyebrow"><T>New company</T></div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}><T>Set up your company</T></h2>
        <p className="secondary" style={{ margin: '6px 0 0' }}><T>You become the Owner. Next you choose how your company is organised into departments, then invite your team.</T></p>
      </div>
      <RegisterForm />
      <p className="small muted" style={{ margin: 0, textAlign: 'center' }}><T>Already registered?</T> <Link href="/sign-in" className="task-link"><T>Sign in</T></Link></p>
    </Card>
  );
}
