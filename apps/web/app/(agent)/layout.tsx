import './agent.css';
import { me as getMe } from '@/lib/api';

/** Full-screen surfaces of the agent prototype (the WhatsApp simulator and the decision pages a chat opens): no sidebar. Signed-in only (middleware sends everyone else to sign-in). */
export default async function AgentLayout({ children }: { children: React.ReactNode }) {
  await getMe();
  return <>{children}</>;
}
