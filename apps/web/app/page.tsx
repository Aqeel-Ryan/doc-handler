import { redirect } from 'next/navigation';
import { me as getMe } from '@/lib/api';
import { homeFor } from '@/lib/roles';

export default async function Home() { redirect(homeFor((await getMe()).user)); }
