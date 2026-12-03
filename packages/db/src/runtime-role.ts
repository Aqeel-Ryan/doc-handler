import type { Db } from './index.ts';

/**
 * The tenant isolation of the whole product rests on one fact: the database role the app runs as cannot bypass row-level security (MARSA-SEC-031). A DATABASE_URL set by mistake to the
 * owner or an administrator would remove that silently. This reads what the connection actually is, and a production start refuses a role that is a superuser, can bypass row-level
 * security, or owns the tables (an owner is not held to row-level security unless FORCE is set, and a migration could change that).
 */
export async function runtimeRoleProblems(db: Db): Promise<string[]> {
  const r = (await db.query(`SELECT current_user AS name, r.rolsuper, r.rolbypassrls, (SELECT count(*)::int FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = current_user) AS owned FROM pg_roles r WHERE r.rolname = current_user`)).rows[0] as { name: string; rolsuper: boolean; rolbypassrls: boolean; owned: number } | undefined;
  if (!r) return ['the database role of this connection could not be read'];
  const out: string[] = [];
  if (r.rolsuper) out.push(`the database role "${r.name}" is a superuser: row-level security does not apply to it`);
  if (r.rolbypassrls) out.push(`the database role "${r.name}" can bypass row-level security`);
  if (r.owned > 0) out.push(`the database role "${r.name}" owns ${r.owned} tables: the app must run as a role that owns none (DATABASE_URL is the app role, DATABASE_OWNER_URL is for migrations only)`);
  return out;
}
export async function assertRuntimeRole(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if ((env.NODE_ENV ?? '').trim().toLowerCase() !== 'production') return;
  const p = await runtimeRoleProblems(db);
  if (p.length) throw new Error(`Refusing to start in production:\n - ${p.join('\n - ')}`);
}
