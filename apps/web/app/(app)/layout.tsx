import { Sidebar } from '@/components/layout/Sidebar';
import { api, lang, me as getMe } from '@/lib/api';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  const me = await getMe();
  let counts = { today: 0, review: 0 };
  try {
    counts = await api<{ today: number; review: number }>('/home/counts');
  } catch {
    /* API down: render the shell anyway */
  }
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <div className="shell">
        <div className="side-col"><Sidebar me={me} counts={counts} lang={l} /></div>
        <main id="main">
          {me?.sandbox && me.permissions.includes('message.approve_send') && (
            <p className="banner sandbox" style={{ margin: '0 0 20px', borderRadius: 12 }} role="note">Sandbox: messages go to you, not to customers.</p>
          )}
          {children}
        </main>
      </div>
    </>
  );
}
