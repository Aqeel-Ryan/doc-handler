import { GoogleCallback } from '@/components/features/account/GoogleCallback';

/** Google sends the person back here after its consent page. */
export default async function Callback({ searchParams }: { searchParams: Promise<{ code?: string; state?: string; error?: string }> }) {
  const p = await searchParams;
  return <GoogleCallback code={p.code ?? null} state={p.state ?? null} error={p.error ?? null} />;
}
