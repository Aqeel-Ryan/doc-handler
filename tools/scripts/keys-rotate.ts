// KEY ROTATION AND THE ONE-TIME SEALING OF STORED FILES (round 5.2; docs/records/SEALING.md has the operator's steps). Runs on the OWNER connection (DATABASE_OWNER_URL): the app role may not
// update every sealed column. Never prints a key or a value: key ids and counts only (`new-key` writes the new key to a file of mode 0600, never to the screen).
//   pnpm keys:rotate -- status [--purpose RING]                  how many records of each ring name each key (every record is opened, so a key that does not open one shows as unreadable)
//   pnpm keys:rotate -- new-key --purpose RING --id ID --out F   writes "ID=<32 random bytes, base64>" to the new file F (0600), to be added to <RING>_KEYS in the secret store
//   pnpm keys:rotate -- run --purpose RING                       seals every record of the ring again under its ACTIVE key (idempotent, resumable, audited); says when the rotation is complete
//   pnpm keys:rotate -- retire --purpose RING --key OLD          records OLD as retired, refused while anything still uses it; then remove OLD from the environment
//   pnpm files:seal                                              the one-time sealing of the files stored before round 5.2 (= run --purpose FILE)
// files:seal and every FILE run PERMANENTLY DELETE the older versions of each object in the bucket once its new copy has been read back and opened: mirror the bucket first (SEALING.md).
// RING is MFA, MAIL, LEARN, WA or FILE. FILE needs the object store settings (S3_ENDPOINT, S3_BUCKET, ...).
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { columnUsage, fileUsage, KEY_PURPOSES, newKeyEntry, retireKey, rotateRing, sealedObjectStore, type KeyPurpose } from '@spot/kernel';
import { objectStoreFromEnv } from '../../packages/storage/src/index.ts';

loadEnv();
const { values, positionals } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { purpose: { type: 'string' }, id: { type: 'string' }, out: { type: 'string' }, key: { type: 'string' } },
  allowPositionals: true, strict: true,
});
const usage = 'Usage: pnpm keys:rotate -- status [--purpose RING] | new-key --purpose RING --id ID --out FILE | run --purpose RING | retire --purpose RING --key OLD   (RING: MFA, MAIL, LEARN, WA, FILE)';
const ringOf = (p: string | undefined): KeyPurpose | null => (p && (KEY_PURPOSES as readonly string[]).includes(p.toUpperCase()) ? (p.toUpperCase() as KeyPurpose) : null);

async function main(): Promise<void> {
  const cmd = positionals[0];
  const ring = ringOf(values.purpose);
  if (cmd === 'new-key') {
    if (!ring || !values.id || !values.out) { console.error(usage); process.exitCode = 2; return; }
    fs.writeFileSync(values.out, `${newKeyEntry(values.id)}\n`, { mode: 0o600, flag: 'wx' });   // never overwrites a file
    console.log(`A new ${ring} key "${values.id}" was written to ${values.out} (mode 0600). Add it to the ring's KEYS variable in the secret store, make it active, restart, then run: pnpm keys:rotate -- run --purpose ${ring}`);
    return;
  }
  if (!['status', 'run', 'retire'].includes(cmd ?? '') || (cmd !== 'status' && !ring)) { console.error(usage); process.exitCode = 2; return; }
  const db = createPool(process.env.DATABASE_OWNER_URL || process.env.DATABASE_URL);
  const needsStore = cmd === 'status' ? !ring || ring === 'FILE' || ring === 'WA' : ring === 'FILE' || ring === 'WA';   // WA too: its files from before 5.2 are in the bucket
  const store = needsStore ? sealedObjectStore(objectStoreFromEnv(process.env)) : null;
  try {
    if (cmd === 'status') {
      for (const p of ring ? [ring] : KEY_PURPOSES) {
        const u = p === 'FILE' ? await fileUsage(store!, { verify: true, db }) : await columnUsage(db, p, { verify: true });
        const wa = p === 'WA' ? await fileUsage(store!, { prefix: 'whatsapp/' }) : null;
        console.log(`${p}: by key ${JSON.stringify(u.byKey)}; unbound ${u.unbound}; unreadable ${u.unreadable}${p === 'FILE' ? `; plain ${u.plain}; WhatsApp files sealed the old way ${u.waLegacy} (not opening ${u.waLegacyUnreadable}); no row ${u.noRow}; outside a company ${u.outsideCompany}` : ''}${wa ? `; WhatsApp files in the bucket still sealed with this ring ${wa.waLegacy} (not opening ${wa.waLegacyUnreadable})` : ''}`);
      }
      return;
    }
    if (cmd === 'run') {
      const r = await rotateRing(db, ring!, { store, actor: 'system:keys-rotate' });
      const { outsideCompany, noRow, ...counts } = r.counts;
      console.log(`${r.purpose}: active key "${r.active}". ${JSON.stringify(counts)}`);
      if (noRow.length) console.log(`${noRow.length} object(s) are held by no row (a deleted WhatsApp message, a hand-over PDF with no draft) and were not touched; the purge and the sweep delete them (first: ${noRow.slice(0, 5).join(', ')})`);
      if (outsideCompany.length) console.log(`${outsideCompany.length} object(s) name no company and were not touched (first: ${outsideCompany.slice(0, 5).join(', ')})`);
      if (r.complete) console.log(`COMPLETE: nothing of ${r.purpose} uses another key.${r.unusedKeys.length ? ` Unused now: ${r.unusedKeys.join(', ')} (retire each with: pnpm keys:rotate -- retire --purpose ${r.purpose} --key <id>)` : ''}`);
      else { console.log(`NOT complete: still left ${JSON.stringify(r.leftOver)}. Run it again; a record no loaded key opens needs its key loaded.`); process.exitCode = 1; }
      return;
    }
    const r = await retireKey(db, ring!, values.key ?? '', { store, actor: 'system:keys-rotate' });
    if (r.retired) console.log(`"${values.key}" of ${ring} is retired: nothing uses it. Remove it from the ring's KEYS variable (and the single KEY variable if it was "default"), then restart.`);
    else { console.error(`Not retired: ${r.why}`); process.exitCode = 1; }
  } finally { await db.end(); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exitCode = 1; });
