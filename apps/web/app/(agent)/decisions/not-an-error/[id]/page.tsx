import type { Viewport } from 'next';
import { notFound } from 'next/navigation';
import { NotAnError } from '@/components/features/agent-chat/NotAnError';
import type { DecisionCard } from '@/components/features/agent-chat/types';
import { api, me as getMe } from '@/lib/api';

export const metadata = { title: 'Not an error' };
/** Phone first: these pages open from a WhatsApp button. cover lets the button bar clear the iPhone home bar (env(safe-area-inset-*)). */
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

/** Signed-in page for "Not an error", opened from a chat. */
export default async function NotAnErrorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  const card = await api<DecisionCard>(`/decisions/cards/${id}`).catch((e: { status?: number }) => {
    if (e.status === 404) notFound();
    throw e;
  });
  return <NotAnError card={card} tz={me?.user?.timezone ?? 'Asia/Qatar'} viewerId={me?.user?.id ?? null} />;
}
