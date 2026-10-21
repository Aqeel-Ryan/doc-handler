import './globals.css';
// Figtree is self-hosted: bundled from @fontsource and served by the app (no font CDN).
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import '@fontsource/figtree/700.css';
import type { Metadata, Viewport } from 'next';
import { lang } from '@/lib/api';

export const metadata: Metadata = { title: 'MARSA', description: 'Checks that every document on a shipment agrees, and writes the follow-up messages.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  return (
    <html lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>
      <body>{children}</body>
    </html>
  );
}
