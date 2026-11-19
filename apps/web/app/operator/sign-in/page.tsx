import { OperatorSignIn } from '@/components/features/operator/OperatorParts';
import { Card } from '@/components/ui';

export default function OperatorSignInPage() {
  return (
    <main className="op-main" id="main" style={{ display: 'grid', placeItems: 'center', minBlockSize: '100dvh', padding: 16 }}>
      <Card className="auth-card" style={{ inlineSize: 'min(100%, 420px)' }}>
        <div>
          <div className="eyebrow">MARSA platform</div>
          <h2 style={{ fontSize: 28, marginBlockStart: 4 }}>Operator sign-in</h2>
          <p className="secondary" style={{ margin: '6px 0 0' }}>For the people who run MARSA, not for companies using it.</p>
        </div>
        <OperatorSignIn />
      </Card>
    </main>
  );
}
