import { GoogleCallback } from '@/components/features/account/GoogleCallback';

/** Microsoft sends the person back here after its sign-in page (Outlook / Microsoft 365). */
export default async function Callback({ searchParams }: { searchParams: Promise<{ code?: string; state?: string; error?: string }> }) {
  const p = await searchParams;
  return <GoogleCallback provider="microsoft" code={p.code ?? null} state={p.state ?? null} error={p.error ?? null} />;
}
