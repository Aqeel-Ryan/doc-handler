import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * MIGRATIONS ARE LOCKED. An applied migration is never edited: add a new one (see "Migrations are locked" in docs/plans/SPOT-PLAN.md).
 * Two guards:
 *   1. a file that is committed at HEAD must be byte-for-byte the same in the working tree (read-only git: ls-tree and show);
 *   2. every existing migration is pinned below by sha256, so an edit that is committed together with its own change (git would then agree) still fails.
 * A NEW file (not at HEAD, not in the table) is fine. A deleted file fails.
 */
const ROOT = resolve(import.meta.dirname, '../../..');
const DIR = 'packages/db/migrations';
const MSG = 'An applied migration is never edited: add a new migration instead.';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/**
 * The pinned table. From the first deployed database on, a line of this table is NEVER edited: changing one is a visible, reviewed act that means a migration that production already ran
 * was changed. New migrations add a new line (optional: a new file is allowed without one until its commit).
 */
const PINNED: Record<string, string> = {
  '0001_spot.sql': '3331fca496aef94aac59857342fd1f993a09cfd0349c9680af60a9acbf87c11e',
  '0002_alias_source.sql': 'c8280158fc832d98efe6a12bdcdd1eebe862c879e510caa78af8026133c1d037',
  '0003_intake.sql': '553fce232dc34542df316947f633b0257a9830ae3e3116ccafc22d11264dfa18',
  '0004_lane_mode_unknown.sql': '1291b5168b0dbcb98c6b8057988eabd244180c79f3f1e1a0c52ff4ab71f1ab9c',
  '0005_name_confirm_and_hold.sql': '42668aa131ead60a66cebef481549f0f1aa6b1e225bc0502d67f73dc3c2244b1',
  '0006_triage_label.sql': 'fc79729769205d10cab1b4c08ee474d2f68f976ce65e336169fc959ab13882fc',
  '0007_sourcing.sql': '0b3e94dfba8a01f14054d725faec38957519014f2ac932640ab547860b82015e',
  '0008_ledger_provider_ref.sql': 'a671a2a1c6fed0dd484aa6a7e1ad017bccb5f45c5c712a1f8579e8182d2e4c42',
  '0009_compare_quote_send_sanctions.sql': '7cfd711d39c1e512b60346bbc969ed663c432a03f28122889b8091e6a8cb1dd6',
  '0010_incomplete_choice.sql': 'a6a340a73de1c1bba25d9108886e1d13444fb629e218691188f58862e4f76656',
  '0012_after_sending.sql': 'f4b5d379562d1bd0a3a5758b544605845dc50084f504d0e0789b868bfe2f28a9',
  '0015_destination_tariff.sql': '744d90328477ad514b31d2ca23a0a28471ac62b537821ef33ae93b3fbd4eba6c',
  '0016_rate_sheets.sql': '558047f8fec901142a542ef3b5d3d6e4606db155089628358e4c7758ff73e937',
  '0017_fx_rates.sql': 'b1c49087d3d521fd9df2c1fecd7149f2015697c3421cf6ad716b1883e5844033',
  '0018_volumetric_divisor.sql': '710934fa25b86e57f493641dbe93569736c34b2f788329581f4481a7175917fb',
  '0019_quote_evidence.sql': 'ac8504edca14d36bcde4c27797324bc6e5b8b92aab4c89b199ae43023467bf12',
  '0020_coverage_confirm.sql': '137cc2e29db539911e3fae1e1c8fb8fb29ac5f77798069303079704aec28b7dc',
  '0023_image_reads.sql': '2bbcac6e8481477215cae466f2ffa9cb349bd4ac3ca8c3eae06f6421d867fba7',
  '0024_payment_terms.sql': '51f7ed34089cd0631e4f511e424b6a0f4f21c63b89adbe52e779afe2b01b5072',
  '0025_rfq_parties.sql': '59a7b62add0ac87d9a1ffc158cab65151c3fea892cf62f14d0ff4c23755b5c10',
  '0026_image_rfq.sql': 'f19d9c86733a72843a2181231fc78515c97d7839dd1fa49d57cbfd8b18fb45e2',
  '0027_aqeel.sql': '9f82f66380be3e15a07647bdc24ef59962d6347339e8e9a1cfb8b5faa4cd9387',
  '0028_mail_visibility.sql': '23cde779db31772dbd320c9c3a773886a797e9de953f58e0e855a40baa9e2bca',
  '0029_aqeel_polish_off.sql': 'cc1e734e81a4b29da1e42e6dfa7cb552ce1059e74d5ce4ddac3544ece158c1fc',
  '0031_customer_address_and_kept_sentences.sql': 'db2b4a56505eb3cee35f1380f0c34d19f78190f7443ea095bf58cb4fb735eff0',
  '0033_reply_file_not_stored.sql': '6a37afeafbeef554e9738cd0dc9d58aada86e038f87f555168d54155d3aac1da',
  '0034_account_lockout_notice.sql': '9b0cb48a508a124e701eaeca1ebda0157abf23ec54955e48b32e6c30ede70e47',
  '0035_roles.sql': 'c21dbb3ac99397e568e6ca4df87123fc4103b4e9282753bb43fca411e706d643',
  '0036_approvals.sql': '477dfea9917d494147b42a26156578527b54f8daadd52db134c4978aa11a2108',
  '0037_mailbox_mail_tier.sql': '82866b2743bca034f8b8b46a524551660c2c8c23507532c7df80662581d32b9d',
  '0040_rfq_signal.sql': '55ec25caecda70db0cda5c7ffa91ba6e728f1309b23077528f8978504489bc3c',
  '0038_inbox_3b_refs_and_purge.sql': '418136d314bebb03dc0d26aacd4a65b7776293b2ec7d48d4acdc3dd0ca21ded2',
  '0039_rfq_user_view.sql': 'fc1a92cccf6da811ddaaefa3bc050e1aa5bc60f7b2f5992d1cf03e0c128423c7',
  '0041_user_notice_seen.sql': '1977329cd004b3d1cca5a6836dc45b37ed572e0eeb671a36f9f3c0fd09ce795c',
  '0042_rfq_message_forward_kind.sql': '865f070887644fc3d6b6e519172bbd720c8c5014c3e3f47886d892cef73ff63d',
  '0043_rfq_message_footer_snapshot.sql': '5002691662fd9b71818927b913718275ffd40fb3dd261c704688f07c9e534bfd',
  '0044_user_footer.sql': '53b84834aee80cde5a3e968fa3712415f86511ad1e1598ee0671c611351cf322',
  '0049_review_log.sql': '01aea388e82569c9a9c61b00c70e37efe0ab4cb2aa58411ba642a5296610420a',
  '0050_default_markup_unset.sql': 'b61c614058abd359dbd0bed6b003fa4ed84fca11ba9070e16624f1ad7decc7cc',
  '0051_confirmed_once.sql': '3ab2eef6841054b87ff7380b46e3a88263d55b90fbcfd211d6e0cf7d48898c97',
  '0052_learning_entries.sql': '25849e914dc36dafc89ff478edb0f0e08ad1ec37c556f09e79497f11cf4d319c',
  '0048_triage_linked.sql': 'ee491ad44ec4244ac9eb4744c18ffa512e591fa5833c615fdb874ba3c666ef7a',
  '0047_common_dismissal.sql': '609b09fb88ac6f5cd5405d3f0bbb00e9dd99c801635c8e4916eba2861e1f7325',
  '0046_aqeel_card_change_choice.sql': 'e6fb03d31a8b7c35efa37cd3916a9be49aa904163ce6ce1b618f72f1e483605e',
  '0053_outcome_integrity.sql': '237b93bdd75e4d659d135bec859c63d40ab8b0e569e2270f9497d352523bb660',
  '0054_partner_outcome.sql': '8d701320e78350de36ff7a1787b5bc3ea777325ee10340d3856ef847007b2dd8',
  '0055_code_lists.sql': '46020672f6b4e7c24c6aad5e62d914681f59c0b7c3c784cd00628a17e1883963',
  '0056_provenance.sql': 'd89073e7189329a62599648b5275cab0126b18355b4b73053a651b332cdbd8c3',
  '0057_duplicate_flags.sql': '8255717a25bbb45d5a823f20ca6b09e2bf2e0ee25c08dbf207e0f5dc4ab2601a',
  '0058_data_dictionary.sql': 'a4838e6e90226b438d08386347f28a12ead6a78d6d9c9ddc02dd74377f04a91f',
  '0045_user_choice.sql': '944b8564b8535408575b1ad158382db5cc5ce4a4144e2c66fc15d1283b1db23e',
  '0059_ask_colleague.sql': '60c84ecd7b2b7c784c2fc4d0375ca0fb85845cf5ac017b65b6c3ff211efff9cc',
  '0060_cargo_facts.sql': '085c85d9b907a3c0f719f5a67c03e1069e191a4220db78cfd185ad990e7a9b86',
  '0061_lcl_digest.sql': '938441a5397deca7266ae7294c2beb324f13d164dac1e6cb1333d8f4eece8dce',
  '0062_pricing_settings_retired.sql': '0a16fa1395408117631a919be0ad2f98cf4c7ca6f11b57a8e65804e46b42605c',
  '0063_signin_known.sql': 'cd2e84835d71f078fe023e20d3d2cbdbfa84ea642f49600be028f82e2ec27f60',
  '0064_revised_quotation.sql': 'b429388ae92afe8144c93d7158b235c7566da87d57e33b1f137946bf8f50e8b5',
  '0065_after_won.sql': '41e9fdaf1905dbefc176e7c4a091d62a18bde8c6ec51fb6f282e22eea589c75a',
  '0066_handover_mail.sql': '2f19695b885b4c1a4ad71cc975f99dc739ddb477b3185508fa77b9e9247bc1a8',
  '0068_handover_file_delete.sql': '8ad6522e3ab437658f8dff79a6aa17eb2a99a55110e9ecde4b26b5385900f3c7',
  '0067_llm_usage_cache.sql': 'b737115f8b6b10df235e2b38677739dd42ca7f3b2a83b9092df4c18a2096e0a1',
};

/** Edited once before any deployment: exempt from the git comparison (HEAD holds the older text), but pinned above at the CURRENT text, so any further change fails. */
const EXEMPT_FROM_GIT: Record<string, string> = {
  '0007_sourcing.sql': 'edited before first deployment: frozen from now on',
  '0017_fx_rates.sql': 'edited before first deployment: frozen from now on',
};

function git(args: string[]): string | null {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }); } catch { return null; }
}
function gitBytes(args: string[]): Buffer | null {
  try { return execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }); } catch { return null; }
}

describe('migrations are locked', () => {
  const onDisk = readdirSync(join(ROOT, DIR)).filter((f) => f.endsWith('.sql')).sort();

  it('every pinned migration is unchanged (sha256 table) and none is deleted', () => {
    const problems: string[] = [];
    for (const [file, hash] of Object.entries(PINNED)) {
      const p = join(ROOT, DIR, file);
      if (!existsSync(p)) { problems.push(`${file}: deleted. ${MSG}`); continue; }
      if (sha(readFileSync(p)) !== hash) problems.push(`${file}: changed. ${MSG}`);
    }
    expect(problems).toEqual([]);
  });

  it('the exemptions are real, listed in the table, and say why', () => {
    for (const [file, why] of Object.entries(EXEMPT_FROM_GIT)) { expect(PINNED[file], file).toBeTruthy(); expect(why).toMatch(/frozen from now on/); }
  });

  it('every migration committed at HEAD is the same in the working tree (read-only git)', (ctx) => {
    if (git(['rev-parse', '--is-inside-work-tree'])?.trim() !== 'true') { ctx.skip(); return; }   // git is missing or this is not a repository: the table above still guards
    const tracked = git(['ls-tree', '--name-only', 'HEAD', `${DIR}/`]);
    if (tracked === null) { ctx.skip(); return; }
    const problems: string[] = [];
    for (const path of tracked.split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.sql'))) {
      const file = path.slice(path.lastIndexOf('/') + 1);
      if (file in EXEMPT_FROM_GIT) continue;
      const committed = gitBytes(['show', `HEAD:${path}`]);
      if (committed === null) continue;
      const full = join(ROOT, path);
      if (!existsSync(full)) { problems.push(`${file}: deleted. ${MSG}`); continue; }
      if (sha(committed) !== sha(readFileSync(full))) problems.push(`${file}: differs from HEAD. ${MSG}`);
    }
    expect(problems).toEqual([]);
  });

  it('a new migration is allowed: files beyond the table are not an error', () => {
    expect(onDisk.length).toBeGreaterThanOrEqual(Object.keys(PINNED).length);
  });
});
