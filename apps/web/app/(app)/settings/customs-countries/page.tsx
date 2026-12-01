import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { CountriesAdmin, type CountryRow, type EditionRow } from '@/components/features/settings/CountriesAdmin';
import { PaymentSettings, type PaymentSettingsData } from '@/components/features/settings/PaymentSettings';
import { T } from '@/components/T';

/** Settings > Customs countries (Owner): which countries the company clears in, each country's rules with their source and date, and the tariff editions loaded. */
export default async function CustomsCountriesPage() {
  const me = await getMe();
  if (me?.user?.role !== 'owner') notFound();
  const [countries, editions, settings, pay] = await Promise.all([api<CountryRow[]>('/customs/countries'), api<EditionRow[]>('/customs/tariff-editions'), api<{ four_eyes: boolean }>('/customs/settings'), api<PaymentSettingsData>('/customs/payment-settings')]);
  return (
    <>
      <div className="page-head"><h1><T>Customs countries</T></h1></div>
      <CountriesAdmin countries={countries} editions={editions} fourEyes={settings.four_eyes} />
      <div style={{ marginBlockStart: 16 }}><PaymentSettings data={pay} /></div>
    </>
  );
}
