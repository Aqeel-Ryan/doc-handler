import 'server-only';
import { notFound } from 'next/navigation';
import { me as getMe } from './api';
import { seesRfqs, worksRfqs } from './roles';
import type { Me } from './types';

type User = Me['user'];
/**
 * A page for some roles only: anyone else gets the plain not-found page (the API refuses them too: this only keeps a screen from opening that would be empty or refused).
 * `works`: a coordinator or an Owner marked also a coordinator; `sees`: those and a manager; `owner`, `admin`: by role.
 */
export async function guard(allow: 'works' | 'sees' | 'owner' | 'admin' | 'ownerOrWorks' | ((u: User) => boolean)): Promise<Me> {
  const me = await getMe();
  const u = me.user;
  const ok = typeof allow === 'function' ? allow(u) : allow === 'works' ? worksRfqs(u) : allow === 'sees' ? seesRfqs(u) : allow === 'owner' ? u.role === 'owner' : allow === 'admin' ? u.role === 'admin' : u.role === 'owner' || worksRfqs(u);
  if (!ok) notFound();
  return me;
}
