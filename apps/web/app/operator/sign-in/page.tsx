import { OperatorSignIn } from '@/components/features/operator/OperatorSignIn';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** Public page of the operator console: the password, then the code from the authenticator app (two-step sign-in is required; the first time it is set up here). */
export default function OperatorSignInPage() {
  return (
    <Card className="auth-card">
      <h1><T>Operator sign-in</T></h1>
      <OperatorSignIn />
    </Card>
  );
}
