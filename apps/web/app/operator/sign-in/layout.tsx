import { T } from '@/components/T';
import { BrandMark } from '@/components/layout/BrandMark';

/** The operator's sign-in: outside the company app (no sidebar, no company session), the same plain card as the company's sign-in. */
export default function OperatorSignInLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <main className="auth-main" id="main">
        <div className="auth-brand">
          <div className="brand-row"><BrandMark /><span><T>MARSA Spot</T></span></div>
          <p className="auth-tagline"><T>Operator console</T></p>
        </div>
        {children}
      </main>
    </div>
  );
}
