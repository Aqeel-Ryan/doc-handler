import Link from 'next/link';
import { apiMaybe, me as getMe } from '@/lib/api';
import type { TemplateRow } from '@/lib/quotation';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { EmailTemplates } from '@/components/features/quotation/EmailTemplates';

/** Settings > Email templates: the company's wording of the mail MARSA drafts. The Owner edits; the built-in wording is always there to restore. */
export default async function Page() {
  const me = await getMe();
  const data = me.user.role === 'owner' ? await apiMaybe<{ items: TemplateRow[] }>('/email-templates') : null;
  return (
    <div className="page narrow" data-testid="email-templates-page">
      <PageHead title={<T>Email templates</T>} lead={<T>The wording of the emails MARSA drafts for you to read and send. Put a placeholder in double curly brackets where a detail goes, and Spot fills it in.</T>} />
      {data ? <EmailTemplates items={data.items} /> : <p className="muted" data-testid="email-templates-owner-only"><T>Only the Owner changes the wording of emails.</T></p>}
      <p><Link href="/settings" className="task-link"><T>Back to settings</T></Link></p>
    </div>
  );
}
