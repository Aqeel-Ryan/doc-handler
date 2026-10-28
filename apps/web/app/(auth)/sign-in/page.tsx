import { publicApi } from '@/lib/api';
import { SignInForm } from '@/components/features/auth/SignInForm';
import { Card } from '@/components/ui';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const cfg = await publicApi<{ devReset: boolean } | null>('/auth/config').catch(() => ({ status: 0, body: null }));
  return (
    <Card className="auth-card">
      <div>
        <div className="eyebrow">Already have an account</div>
        <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>Sign in</h2>
      </div>
      <SignInForm next={next ?? null} devReset={!!cfg.body?.devReset} />
    </Card>
  );
}
