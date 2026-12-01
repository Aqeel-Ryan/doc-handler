import Link from 'next/link';
import { RegisterForm } from '@/components/features/auth/RegisterForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';
import { registerableModules } from '@/lib/register-modules';

export const dynamic = 'force-dynamic';   // REGISTER_MODULES is read when the page is asked for, not when it is built

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const only = (await searchParams).module ?? null;
  const allowed = registerableModules();
  if (allowed.length === 0) return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 440px)' }}>
      <h2 style={{ fontSize: 28 }}><T>Sign-up is closed</T></h2>
      <p className="secondary"><T>Companies are set up by the MARSA team for now. Ask them for an account.</T></p>
      <p className="small muted" style={{ margin: 0, textAlign: 'center' }}><T>Already registered?</T> <Link href="/sign-in" className="task-link"><T>Sign in</T></Link></p>
    </Card>
  );
  return (
    <Card className="auth-card" style={{ inlineSize: 'min(100%, 440px)' }}>
      <div>
        <div className="eyebrow"><T>New company</T></div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}><T>Set up your company</T></h2>
        <p className="secondary" style={{ margin: '6px 0 0' }}><T>You become the Owner. Next you choose how your company is organised into departments, then invite your team.</T></p>
      </div>
      <RegisterForm only={only} allowed={allowed} />
      <p className="small muted" style={{ margin: 0, textAlign: 'center' }}><Link href="/modules-info" className="task-link" data-testid="see-modules"><T>See what each module includes</T></Link></p>
      <p className="small muted" style={{ margin: 0, textAlign: 'center' }}><T>Already registered?</T> <Link href="/sign-in" className="task-link"><T>Sign in</T></Link></p>
    </Card>
  );
}
