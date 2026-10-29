'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export function GoogleCallback({ code, state, error }: { code: string | null; state: string | null; error: string | null }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(error ? 'Google did not connect the mailbox (you may have pressed Cancel).' : null);
  const sent = useRef(false);
  useEffect(() => {
    if (error || !code || !state || sent.current) return;
    sent.current = true;
    apiFetch('/mail/google/callback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, state }) })
      .then(async (r) => {
        if (!r.ok) return setMsg(await errorText(r));
        const b = await r.json();
        router.replace(b.purpose === 'send' ? '/account?mail=send' : '/mail/preview');
      });
  }, [code, state, error, router]);
  return (
    <Card className="card-pad" style={{ maxInlineSize: 560 }}>
      <h1 style={{ fontSize: 28 }}>Connecting your mailbox</h1>
      {msg ? <p role="alert">{msg} <Link href="/account">Back to your account</Link></p> : <p role="status">One moment…</p>}
    </Card>
  );
}
