import { api, t as getT } from '@/lib/api';
import { Branding } from '@/components/features/rates/Branding';

export default async function BrandingPage() {
  const [d, b] = await Promise.all([getT(), api<{ brand_color: string | null; brand_name_ar: string | null; brand_contact: string | null; quote_terms_en: string | null; quote_terms_ar: string | null; has_logo: boolean }>('/settings/branding')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^br_/.test(k))) as Record<string, string>;
  return (<><div className="page-head"><h1>{t.br_title}</h1><p dir="auto">{t.br_intro}</p></div><Branding t={t} b={b} /></>);
}
