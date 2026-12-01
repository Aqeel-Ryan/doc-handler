import { api } from '@/lib/api';
import { EmailTemplates, type KindRow } from '@/components/features/settings/EmailTemplates';
import { T } from '@/components/T';

/** The wording of the emails MARSA drafts: the system default, the company's (an Owner or Manager's, lockable) and your own. Every email is still a draft you approve. */
export default async function EmailTemplatesPage() {
  const kinds = await api<KindRow[]>('/settings/email-templates');
  const jobs = await api<Array<{ id: string; reference: string }>>('/jobs').catch(() => []);
  return (
    <>
      <div className="page-head"><h1><T>Email templates</T></h1></div>
      <EmailTemplates kinds={kinds} jobs={Array.isArray(jobs) ? jobs.slice(0, 30).map((j) => ({ id: j.id, reference: j.reference })) : []} />
    </>
  );
}
