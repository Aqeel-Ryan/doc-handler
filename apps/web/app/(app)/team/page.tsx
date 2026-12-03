import { api, me as getMe } from '@/lib/api';
import type { Team } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { TeamView } from '@/components/features/team/TeamView';
import { T } from '@/components/T';

export default async function TeamPage() {
  const [me, team] = await Promise.all([getMe(), api<Team>('/team')]);
  return (
    <div className="page">
      <PageHead title={<T>Team</T>} lead={<T>The people who work RFQs. The Owner invites them with a link, so no mail is sent.</T>} />
      <TeamView team={team} meId={me.user.id} isOwner={me.user.role === 'owner'} />
    </div>
  );
}
