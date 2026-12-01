'use client';
import { useRouter } from 'next/navigation';
import { HitRow, type Hit } from './SanctionsPanel';

export function HitRowClient({ h, t, canDecide }: { h: Hit; t: Record<string, string>; canDecide: boolean }) {
  const router = useRouter();
  return <HitRow h={h} t={t} canDecide={canDecide} onDone={() => router.refresh()} />;
}
