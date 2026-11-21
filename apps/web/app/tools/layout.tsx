import Link from 'next/link';
import { lang } from '@/lib/api';
import { LangSwitch } from '@/components/features/tools/LangSwitch';
import { tt } from '@/lib/tools/text';

/** The public tools: no sign-in and no sidebar. Nothing on these pages calls MARSA's API; everything is worked out in the browser. */
export const metadata = { title: 'Free freight tools | MARSA', description: 'Incoterms 2020, a demurrage and detention calculator, an ROI calculator and a consignment note template. No sign-in; nothing leaves your browser.' };
export default async function ToolsLayout({ children }: { children: React.ReactNode }) {
  const l = (await lang()) as 'en' | 'ar';
  const t = tt(l);
  return (
    <div className="auth-shell" style={{ alignItems: 'flex-start' }}>
      <main className="auth-main" id="main" style={{ maxInlineSize: 1100, inlineSize: '100%', paddingInline: 16 }}>
        <header className="tools-noprint" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBlockEnd: 16 }}>
          <div className="brand-row"><span className="brand-mark" aria-hidden>M</span>MARSA <span className="small muted">{t.brand_note}</span></div>
          <nav aria-label="Tools" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginInlineStart: 'auto' }}>
            <Link href="/tools">{t.home}</Link><Link href="/tools/incoterms">{t.t_inc}</Link><Link href="/tools/demurrage">{t.t_dnd}</Link><Link href="/tools/roi">{t.t_roi}</Link><Link href="/tools/consignment-note">{t.t_cn}</Link>
          </nav>
          <LangSwitch current={l} label={t.lang} />
        </header>
        {children}
        <p className="small muted tools-noprint" data-testid="no-send" style={{ marginBlockStart: 24 }}>{t.no_send}</p>
      </main>
    </div>
  );
}
