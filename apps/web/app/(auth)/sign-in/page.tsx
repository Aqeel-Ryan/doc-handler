import { SignInForm } from '@/components/features/auth/SignInForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <Card className="auth-card">
      <h1><T>Sign in</T></h1>
      <SignInForm next={next ?? null} />
    </Card>
  );
}
