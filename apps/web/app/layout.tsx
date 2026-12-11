import './globals.css';
// Figtree is self-hosted: bundled from @fontsource and served by the app (no font CDN).
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import '@fontsource/figtree/700.css';
import '@fontsource/figtree/800.css';
import type { Metadata, Viewport } from 'next';
import { lang } from '@/lib/api';
import { LangProvider } from '@/components/T';

// eslint-disable-next-line marsa/no-hardcoded-ui-text -- page metadata for the browser tab: static, English, not interface text
export const metadata: Metadata = { title: 'MARSA Spot', description: 'From a freight request to a quotation.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  return (
    <html lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>
      <body><LangProvider lang={l}>{children}</LangProvider></body>
    </html>
  );
}
