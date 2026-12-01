import { T } from '@/components/T';
import { BrandMark } from '@/components/layout/BrandMark';
/** Sign-in pages: no sidebar; MARSA with a one-line tagline, sign-in centred. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <main className="auth-main" id="main">
        <div className="auth-brand">
          <div className="brand-row"><BrandMark /><T>MARSA</T></div>
          <p className="auth-tagline"><T>More shipments. Better margins. Nothing missed.</T></p>
        </div>
        {children}
      </main>
    </div>
  );
}
