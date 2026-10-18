import { api } from '@/lib/api';
import { PurgePanel, type PurgePreview } from '@/components/PurgePanel';
import { ToleranceRow, type ToleranceRule } from '@/components/ToleranceRow';

/** Phase 1 Settings: rule tolerances and purge. No roles yet: admin-only before a second user (docs/DECISIONS.md D-24). */
export default async function SettingsPage() {
  const [rules, purge] = await Promise.all([api<ToleranceRule[]>('/settings/tolerances'), api<PurgePreview>('/purge')]);
  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <div className="notice">Everyone who can open this app can change these settings and purge data. They must become admin-only before a second user is added.</div>
      <section className="panel" style={{ marginBlockEnd: 16 }}>
        <h2>Rule tolerances</h2>
        <div className="body small muted">How far values may differ across documents before a mismatch is raised. Defaults come from rules/*.yaml; changes apply from the next check of each shipment.</div>
        <table>
          <thead><tr><th>Rule</th><th>Default</th><th>Tolerance for this company</th><th>Changed</th></tr></thead>
          <tbody>{rules.map((r) => <ToleranceRow key={`${r.id}:${r.override?.at ?? ''}`} r={r} />)}</tbody>
        </table>
      </section>
      <section className="panel">
        <h2>Purge archived shipments</h2>
        <PurgePanel p={purge} />
      </section>
    </>
  );
}
