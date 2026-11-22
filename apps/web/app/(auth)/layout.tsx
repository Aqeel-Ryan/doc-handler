import { T } from '@/components/T';
/** Sign-in pages: no sidebar; MARSA with a one-line tagline, sign-in centred. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <main className="auth-main" id="main">
        <div className="auth-brand">
          <div className="brand-row"><span className="brand-mark" aria-hidden>M</span><T>MARSA</T></div>
          <p className="auth-tagline"><T>One workspace for every freight file, from first quote to final invoice.</T></p>
        </div>
        {children}
      </main>
    </div>
  );
}
