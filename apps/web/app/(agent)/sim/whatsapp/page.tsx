import { notFound } from 'next/navigation';
import { WhatsAppSim } from '@/components/features/agent-chat/WhatsAppSim';
import type { DecisionsData } from '@/components/features/agent-chat/types';
import { api, me as getMe } from '@/lib/api';

export const metadata = { title: 'WhatsApp simulator' };

/** Development only: a phone chat for the signed-in person, carrying their decision cards (agent prototype, D-46). */
export default async function SimPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  const me = await getMe();
  const data = await api<DecisionsData>('/decisions');
  if (!data.enabled) notFound();
  return <WhatsAppSim name={me?.user?.display_name ?? 'you'} />;
}
