import { notFound } from 'next/navigation';
import { NotAnError } from '@/components/features/agent-chat/NotAnError';
import type { DecisionCard } from '@/components/features/agent-chat/types';
import { api } from '@/lib/api';

export const metadata = { title: 'Not an error' };

/** Signed-in page for "Not an error", opened from a chat. */
export default async function NotAnErrorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const card = await api<DecisionCard>(`/decisions/cards/${id}`).catch((e: { status?: number }) => {
    if (e.status === 404) notFound();
    throw e;
  });
  return <NotAnError card={card} />;
}
