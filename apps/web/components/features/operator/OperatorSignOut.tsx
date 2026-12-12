'use client';
import { useRouter } from 'next/navigation';
import { apiFetch, forgetCsrf, json } from '@/lib/client';
import { T } from '@/components/T';

export function OperatorSignOut() {
  const router = useRouter();
  return (
    <button type="button" className="button small" data-testid="operator-sign-out" onClick={async () => {
      await apiFetch('/operator/auth/sign-out', json('POST'));
      forgetCsrf();
      router.replace('/operator/sign-in'); router.refresh();
    }}><T>Sign out</T></button>
  );
}
