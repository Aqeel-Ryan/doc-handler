'use client';
import { createContext, useContext } from 'react';
import { translate, type TrLang } from '@/lib/tr';

const LangContext = createContext<TrLang>('en');

/** Set once, in the root layout, from the language cookie: every `<T>` and `useTr()` below it reads it. */
export function LangProvider({ lang, children }: { lang: TrLang; children: React.ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>;
}

export const useLang = (): TrLang => useContext(LangContext);

/** For text that is not a JSX child (a placeholder, a title, an aria-label, a label in a list): `const tr = useTr(); placeholder={tr('Search')}`. */
export function useTr() {
  const lang = useLang();
  return (text: string, vars?: Record<string, string | number | null | undefined>) => translate(text, lang, vars);
}

/** A piece of interface text, in the reader's language: `<T>Take it</T>`. The children must be plain text; put a `{name}` placeholder and `vars` for a value in the middle. */
export function T({ children, vars }: { children: string; vars?: Record<string, string | number | null | undefined> }) {
  return <>{translate(children, useLang(), vars)}</>;
}

/** Shows a string that was marked with msg() where it was defined: `<TD>{item.label}</TD>`. A string with no Arabic entry shows in English (the parity test keeps that from shipping). */
export function TD({ children, vars }: { children: string; vars?: Record<string, string | number | null | undefined> }) {
  return <>{translate(children, useLang(), vars)}</>;
}

/** For a string held in a variable that was marked with uiText() where it was defined (a placeholder, a title): `const trd = useTrD(); title={trd(c.hint)}`. */
export function useTrD() {
  const lang = useLang();
  return (text: string) => translate(text, lang);
}
