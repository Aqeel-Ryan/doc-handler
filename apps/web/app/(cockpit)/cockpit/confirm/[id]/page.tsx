import { notFound } from 'next/navigation';
import { ConfirmSend } from '@/components/features/cockpit/ConfirmSend';
import type { DecisionCard } from '@/components/features/cockpit/types';
import { api, me as getMe } from '@/lib/api';

export const metadata = { title: 'Confirm message' };

/** Signed-in confirm page for a Send choice made in the cockpit or a chat (D-35). */
export default async function ConfirmPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  const card = await api<DecisionCard>(`/cockpit/cards/${id}`).catch((e: { status?: number }) => {
    if (e.status === 404) notFound();
    throw e;
  });
  return <ConfirmSend card={card} tz={me?.user?.timezone ?? 'Asia/Qatar'} />;
}
