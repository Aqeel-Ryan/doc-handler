'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

export interface WhatsappStatus { configured: boolean; linked: { phone_tail: string; linked_at: string } | null }
interface Code { code: string; minutes: number; number: string | null; link: string | null }

/** Link this person's WhatsApp number: make a code, send it from the phone, then ask MARSA about shipments and jobs in chat. */
export function Whatsapp({ s }: { s: WhatsappStatus }) {
  const router = useRouter();
  const [code, setCode] = useState<Code | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [waiting, setWaiting] = useState<string | null>(null);

  // While a code is showing, look every 3 seconds whether it has arrived: the page then switches to "Linked" by itself.
  useEffect(() => {
    if (!code || s.linked) return;
    const t = setInterval(async () => {
      const r = await apiFetch('/whatsapp').catch(() => null);
      if (r?.ok && (await r.json()).linked) router.refresh();
    }, 3000);
    return () => clearInterval(t);
  }, [code, s.linked, router]);

  if (!s.configured) return <p className="secondary">WhatsApp is not set up for this installation yet.</p>;

  const make = async () => {
    setBusy(true); setError(null);
    const r = await apiFetch('/whatsapp/link-code', { method: 'POST' });
    setBusy(false);
    if (!r.ok) return setError(await errorText(r));
    setCode(await r.json());
  };
  const unlink = async () => {
    setBusy(true); setError(null);
    const r = await apiFetch('/whatsapp/unlink', { method: 'POST' });
    setBusy(false);
    if (!r.ok) return setError(await errorText(r));
    setCode(null);
    router.refresh();
  };

  return (
    <div className="form-stack">
      {s.linked ? (
        <>
          <p className="notice ok" role="status" style={{ margin: 0 }}>Linked to the number ending {s.linked.phone_tail}. Send it a shipment or job reference, or &ldquo;help&rdquo;.</p>
          <div><button className="button" disabled={busy} onClick={unlink}>Unlink this number</button></div>
        </>
      ) : (
        <>
          <p className="secondary" style={{ margin: 0 }}>Ask MARSA about a shipment or job from WhatsApp. It answers only you, and shows what you can see on the web.</p>
          {code ? (
            <div className="stack" style={{ gap: 8 }}>
              <p style={{ margin: 0 }}>Send this from your phone{code.number ? <> to <strong>{code.number}</strong></> : ' to the MARSA WhatsApp number'}. It works once, for {code.minutes} minutes.</p>
              <p style={{ margin: 0, fontSize: 28, letterSpacing: 4, fontWeight: 600 }} aria-label="Link code">{code.code}</p>
              {code.link && <div><a className="button primary" href={code.link} target="_blank" rel="noreferrer">Open WhatsApp</a></div>}
              <div><button className="button" disabled={busy} onClick={async () => {
                setBusy(true); setWaiting(null);
                const r = await apiFetch('/whatsapp');
                setBusy(false);
                if (r.ok && (await r.json()).linked) return router.refresh();
                setWaiting('Not received yet. MARSA has not heard from your phone. Check that you sent the code to the right number and that the webhook is set up, then try again.');
              }}>I sent it</button></div>
              {waiting && <p className="form-error" role="status" style={{ margin: 0 }}>{waiting}</p>}
            </div>
          ) : (
            <div><button className="button primary" disabled={busy} onClick={make}>Get a link code</button></div>
          )}
        </>
      )}
      {error && <p className="form-error" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
