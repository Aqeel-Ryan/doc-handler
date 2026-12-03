import { T } from '@/components/T';
import { BrandMark } from '@/components/layout/BrandMark';

/** Sign-in pages: no rail; the name with a one-line tagline, the card centred. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <main className="auth-main" id="main">
        <div className="auth-brand">
          <div className="brand-row"><BrandMark /><span><T>MARSA Spot</T></span></div>
          <p className="auth-tagline"><T>From a freight request to a quotation.</T></p>
        </div>
        {children}
      </main>
    </div>
  );
}
