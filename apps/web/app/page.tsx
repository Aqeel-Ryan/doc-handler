import { redirect } from 'next/navigation';
import { me as getMe } from '@/lib/api';

/** After sign-in: a new company's Owner sets up first; everyone else goes to their own default module, their role's, the company's only module, or the task list. */
export default async function Home() {
  const me = await getMe();
  if (me?.setup?.needs_setup) redirect('/setup');
  redirect(me?.landing ?? '/tasks');
}
