import type { Viewport } from 'next';
import { notFound } from 'next/navigation';
import { ConfirmSend } from '@/components/features/agent-chat/ConfirmSend';
import type { DecisionCard } from '@/components/features/agent-chat/types';
import { api, me as getMe } from '@/lib/api';

export const metadata = { title: 'Confirm message' };
/** Phone first: these pages open from a WhatsApp button. cover lets the button bar clear the iPhone home bar (env(safe-area-inset-*)). */
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

/** Signed-in confirm page for a Send choice made in a chat (D-35); a WhatsApp URL button opens it. */
export default async function ConfirmPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  const card = await api<DecisionCard>(`/decisions/cards/${id}`).catch((e: { status?: number }) => {
    if (e.status === 404) notFound();
    throw e;
  });
  return <ConfirmSend card={card} tz={me?.user?.timezone ?? 'Asia/Qatar'} viewerId={me?.user?.id ?? null} />;
}
