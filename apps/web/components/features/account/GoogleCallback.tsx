'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

const NAME = { google: 'Google', microsoft: 'Microsoft' } as const;

/** Where Google or Microsoft send the person back after their sign-in page. */
export function GoogleCallback({ code, state, error, provider = 'google' }: { code: string | null; state: string | null; error: string | null; provider?: 'google' | 'microsoft' }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(error ? `${NAME[provider]} did not connect the mailbox (you may have pressed Cancel).` : null);
  const sent = useRef(false);
  useEffect(() => {
    if (error || !code || !state || sent.current) return;
    sent.current = true;
    apiFetch(`/mail/${provider}/callback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, state }) })
      .then(async (r) => {
        if (!r.ok) return setMsg(await errorText(r));
        const b = await r.json();
        router.replace(b.purpose === 'send' ? '/account?mail=send' : '/mail/preview');
      });
  }, [code, state, error, router, provider]);
  return (
    <Card className="card-pad" style={{ maxInlineSize: 560 }}>
      <h1 style={{ fontSize: 28 }}><T>Connecting your mailbox</T></h1>
      {msg ? <p role="alert">{msg} <Link href="/account"><T>Back to your account</T></Link></p> : <p role="status"><T>One moment…</T></p>}
    </Card>
  );
}
