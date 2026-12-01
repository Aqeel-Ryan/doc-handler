'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { T } from '@/components/T';

/** Help: bring the "New here?" box back. The setting lives on the server with the person's profile. */
export function ShowTourBox({ hidden }: { hidden: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!hidden) return <p className="secondary" style={{ margin: 0 }}><T>The tour box is showing in the sidebar.</T></p>;
  return (
    <button className="button" disabled={busy} onClick={async () => {
      setBusy(true);
      const r = await apiFetch('/auth/tour', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: false }) });
      setBusy(false);
      if (r.ok) { router.push(withMsg('/help', 'The tour box is back in the sidebar.')); router.refresh(); }
    }}><T>Show the tour box again</T></button>
  );
}
