import { SignInForm } from '@/components/features/auth/SignInForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <Card className="auth-card">
      <div>
        <div className="eyebrow"><T>Already have an account</T></div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}><T>Sign in</T></h2>
      </div>
      <SignInForm next={next ?? null} />
    </Card>
  );
}
