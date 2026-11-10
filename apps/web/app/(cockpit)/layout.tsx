import './cockpit.css';
import { me as getMe } from '@/lib/api';

/** Full-screen surfaces of the agent prototype: no sidebar. Signed-in only (middleware sends everyone else to sign-in). */
export default async function CockpitLayout({ children }: { children: React.ReactNode }) {
  await getMe();
  return <>{children}</>;
}
