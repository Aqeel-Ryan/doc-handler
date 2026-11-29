import type { Tx } from '@marsa/db';

/** Who is writing: the person's name and their role, both things the company already holds about them. An automation (no person) has neither. */
export async function senderVars(tx: Tx, userId: string | null): Promise<{ sender_name: string | null; sender_role: string | null }> {
  if (!userId) return { sender_name: null, sender_role: null };
  const u = (await tx.query(`SELECT display_name, role, department FROM app_user WHERE id = $1`, [userId])).rows[0];
  return { sender_name: u?.display_name ?? null, sender_role: u ? (u.department ?? u.role) : null };
}
