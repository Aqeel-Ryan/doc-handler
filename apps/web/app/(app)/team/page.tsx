import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import type { Team } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { TeamView } from '@/components/features/team/TeamView';
import { T } from '@/components/T';

/** The Admin's page: people and invitations. The Admin invites the Owner, the coordinators and any managers with a link, so no mail is sent. */
export default async function TeamPage() {
  const me = await getMe();
  if (me.user.role !== 'admin') notFound();
  const team = await api<Team>('/team');
  return (
    <div className="page">
      <PageHead title={<T>Team</T>} lead={<T>The people who use Spot, and what each does. The Admin invites them with a link, so no mail is sent.</T>} />
      <TeamView team={team} meId={me.user.id} />
    </div>
  );
}
