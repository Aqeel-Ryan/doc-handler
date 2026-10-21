import { Icon } from '@/components/ui';

/** Sign-in pages: no sidebar; the dark panel says what MARSA does. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <div className="brand-row"><span className="brand-mark" aria-hidden>M</span>MARSA</div>
        <h1>Shipping documents that agree with each other.</h1>
        <p>MARSA reads your documents, checks that they match, and writes the follow-up messages.</p>
        <ul className="auth-points">
          <li><span className="icon-disc"><Icon name="file" size={18} /></span><div><b>Reads PDFs and phone photos</b><span>Invoices, packing lists, bills of lading.</span></div></li>
          <li><span className="icon-disc"><Icon name="check" size={18} /></span><div><b>Points out what doesn&apos;t match</b><span>Quantities, weights, names and numbers.</span></div></li>
          <li><span className="icon-disc"><Icon name="mail" size={18} /></span><div><b>Writes the chase messages</b><span>You read each one and press Send.</span></div></li>
        </ul>
      </aside>
      <main className="auth-main" id="main">{children}</main>
    </div>
  );
}
