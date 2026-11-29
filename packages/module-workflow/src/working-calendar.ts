import type { Tx } from '@marsa/db';
import { weekendNumbers, type ProfileFields } from '@marsa/kernel';
import { DEFAULT_CALENDAR, addWorkingDays, type Calendar } from './followups/calendar.ts';

/**
 * Every working-day calculation reads the same calendar: the weekend days and time zone of the country's profile, and the company's own holiday list (the days the Owner entered under Settings
 * > Working week). A working day is not a weekend day and not a holiday.
 */
export async function holidaySet(tx: Tx): Promise<ReadonlySet<string>> {
  return new Set((await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM public_holiday`)).rows.map((r) => r.day as string));
}

/** The calendar of a country profile with the company's holidays. A profile that names no weekend or zone leaves the default (and the check that reads it says so). */
export async function calendarOf(tx: Tx, fields: ProfileFields | Record<string, { value: unknown }> | null): Promise<Calendar> {
  const weekend = weekendNumbers(fields?.weekend_days?.value);
  const tz = typeof fields?.timezone?.value === 'string' ? (fields.timezone.value as string) : DEFAULT_CALENDAR.timezone;
  return { ...DEFAULT_CALENDAR, weekend: weekend.length ? weekend : DEFAULT_CALENDAR.weekend, timezone: tz, holidays: await holidaySet(tx) };
}

/** The moment `n` working days after `from`, in the calendar of the profile: the start of that working day's business hours. */
export async function workingDaysAfter(tx: Tx, fields: ProfileFields | Record<string, { value: unknown }> | null, from: Date, n: number): Promise<Date> {
  return addWorkingDays(from, n, await calendarOf(tx, fields));
}
