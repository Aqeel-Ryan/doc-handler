import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import type { Team } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { TeamView } from '@/components/features/team/TeamView';
import { T } from '@/components/T';

/** The Admin's page: people and invitations. The Admin invites the Owner, the coordinators and any managers: each gets a link by email (round 7.2); the Admin is shown the link only when it could not be emailed. */
export default async function TeamPage() {
  const me = await getMe();
  if (me.user.role !== 'admin') notFound();
  const team = await api<Team>('/team');
  return (
    <div className="page">
      <PageHead title={<T>Team</T>} lead={<T>The people who use Spot, and what each does. The Admin invites them by email; the link works once.</T>} />
      <TeamView team={team} meId={me.user.id} />
    </div>
  );
}
