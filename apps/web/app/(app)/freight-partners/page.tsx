import { redirect } from 'next/navigation';

/** The old Records page: the partners now live at /partners. */
export default function Page() {
  redirect('/partners');
}
