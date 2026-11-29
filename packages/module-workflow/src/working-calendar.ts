import type { Tx } from '@marsa/db';
import { weekendNumbers, type ProfileFields } from '@marsa/kernel';
import { addWorkingDays, type Calendar } from './followups/calendar.ts';
import { loadSettings } from './followups/checklist.ts';

/**
 * Every working-day calculation reads the same calendar: the weekend days and time zone of the country's profile, and the company's own holiday list (the days the Owner entered under Settings
 * > Working week). A working day is not a weekend day and not a holiday.
 */
export async function holidaySet(tx: Tx): Promise<ReadonlySet<string>> {
  return new Set((await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM public_holiday`)).rows.map((r) => r.day as string));
}

/** The calendar of a country profile with the company's holidays. What the profile does not say (the weekend, the zone) is the company's own working week (Settings > Working week). */
export async function calendarOf(tx: Tx, fields: ProfileFields | Record<string, { value: unknown }> | null): Promise<Calendar> {
  const own = await loadSettings(tx);
  const weekend = weekendNumbers(fields?.weekend_days?.value);
  const tz = typeof fields?.timezone?.value === 'string' ? (fields.timezone.value as string) : own.timezone;
  return { weekend: weekend.length ? weekend : own.weekendDays, timezone: tz, businessStart: own.businessStart, businessEnd: own.businessEnd, holidays: await holidaySet(tx) };
}

/** The moment `n` working days after `from`, in the calendar of the profile: the start of that working day's business hours. */
export async function workingDaysAfter(tx: Tx, fields: ProfileFields | Record<string, { value: unknown }> | null, from: Date, n: number): Promise<Date> {
  return addWorkingDays(from, n, await calendarOf(tx, fields));
}
