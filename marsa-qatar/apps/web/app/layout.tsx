import './globals.css';
import type { Metadata } from 'next';
import { Rail, type RailShipment } from '@/components/Rail';
import { api, lang, t } from '@/lib/api';

export const metadata: Metadata = { title: 'MARSA — Document consistency', description: 'Cross-checks every document on a shipment and chases what does not match.' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  const d = await t();
  let counts = { today: 0, review: 0 };
  let shipments: RailShipment[] = [];
  let tenant = '';
  try {
    const [today, tasks, ships, ten] = await Promise.all([
      api<unknown[]>('/today'), api<unknown[]>('/review-tasks'), api<RailShipment[]>('/shipments'), api<{ name: string } | null>('/tenant'),
    ]);
    counts = { today: today.length, review: tasks.length };
    shipments = ships;
    tenant = ten?.name ?? '';
  } catch {
    /* API down: render shell anyway */
  }
  return (
    <html lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Sans+Arabic:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet" />
      </head>
      <body>
        <div className="shell">
          <Rail d={d} lang={l} tenant={tenant} shipments={shipments} counts={counts} />
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
