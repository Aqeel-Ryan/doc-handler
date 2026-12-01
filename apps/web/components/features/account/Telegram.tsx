'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

export interface TelegramStatus { configured: boolean; linked: { id_tail: string; linked_at: string } | null }
interface Link { link: string | null; command: string; minutes: number; bot: string | null }

/** Link this person's Telegram to their account: tap the link (or send the command), then ask MARSA about shipments and jobs, privately, in chat. Team only. */
export function Telegram({ s }: { s: TelegramStatus }) {
  const router = useRouter();
  const [link, setLink] = useState<Link | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // While a link is showing, look every 3 seconds whether it has been used: the page then switches to "Linked" by itself.
  useEffect(() => {
    if (!link || s.linked) return;
    const t = setInterval(async () => {
      const r = await apiFetch('/telegram').catch(() => null);
      if (r?.ok && (await r.json()).linked) router.refresh();
    }, 3000);
    return () => clearInterval(t);
  }, [link, s.linked, router]);

  if (!s.configured) return <p className="secondary"><T>Telegram is not set up for this installation yet.</T></p>;
  const act = async (path: string, then: (r: Response) => Promise<void>) => {
    setBusy(true); setError(null);
    const r = await apiFetch(path, { method: 'POST' });
    setBusy(false);
    if (!r.ok) return setError(await errorText(r));
    await then(r);
  };
  return (
    <div className="form-stack">
      {s.linked ? (
        <>
          <p className="notice ok" role="status" style={{ margin: 0 }}><T>Linked to the Telegram account ending</T> {s.linked.id_tail}<T>. Message the bot a shipment or job reference, or &ldquo;help&rdquo;.</T></p>
          <div><button className="button" disabled={busy} onClick={() => act('/telegram/unlink', async () => { setLink(null); router.refresh(); })}><T>Unlink Telegram</T></button></div>
        </>
      ) : (
        <>
          <p className="secondary" style={{ margin: 0 }}><T>For you and your team, privately. It answers only you, and shows what you can see on the web. It never writes to customers.</T></p>
          {link ? (
            <div className="stack" style={{ gap: 8 }}>
              <p style={{ margin: 0 }}><T>Open the link on your phone and tap Start. It works once, for</T> {link.minutes} <T>minutes.</T></p>
              {link.link ? <div><a className="button primary" href={link.link} target="_blank" rel="noreferrer"><T>Open Telegram</T></a></div> : <p style={{ margin: 0 }}><T>Send this to the MARSA bot:</T> <code>{link.command}</code></p>}
            </div>
          ) : (
            <div><button className="button primary" disabled={busy} onClick={() => act('/telegram/link', async (r) => setLink(await r.json()))}><T>Link Telegram</T></button></div>
          )}
        </>
      )}
      {error && <p className="form-error" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
