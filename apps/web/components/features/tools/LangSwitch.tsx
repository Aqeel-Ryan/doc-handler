'use client';
import { useRouter } from 'next/navigation';

/** Switches the page language (the `lang` cookie the app already reads) and reloads the page. */
export function LangSwitch({ current, label }: { current: 'en' | 'ar'; label: string }) {
  const router = useRouter();
  return (
    <button className="button tools-noprint" data-testid="tools-lang" onClick={() => { document.cookie = `lang=${current === 'en' ? 'ar' : 'en'}; path=/; max-age=31536000; samesite=lax`; router.refresh(); }}>{label}</button>
  );
}
