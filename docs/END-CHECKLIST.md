# END-CHECKLIST: manual steps (not part of the build)

Each item is something only a person can do. Added as it comes up.

## Mail and authentication
- [ ] Collect real header samples for the "inside and verified" rule (see SPOT-PLAN.md, Research A). For each case record: `X-MS-Exchange-Organization-AuthAs`, `-AuthSource`, `-AuthMechanism`, `-MessageDirectionality`, `-SCL`, `X-MS-Exchange-CrossTenant-Id`, `X-MS-Exchange-CrossTenant-AuthAs`, `X-OriginatorOrg`, `Authentication-Results`, `Received-SPF`, `ARC-Authentication-Results`, `X-Forefront-Antispam-Report`.
  - (i) M365 user to M365 user, same tenant, read through Graph; also fetch `0x007D` and diff against `internetMessageHeaders`.
  - (ii) An outside message with a forged internal From (AuthAs must read Anonymous).
  - (iii) A forwarded message, a shared-mailbox message, a hybrid or gateway message.
  - (iv) Gmail internal and external, with Authentication-Results, Received-SPF, DKIM-Signature, ARC-*.
  - (v) IMAP samples from each provider.
- [ ] Connect real mailboxes (own login, common mailbox) and try a send from each provider.

## Privacy and hosting
- [ ] Decide where model processing may run before production (region, provider route).
- [ ] Privacy text in the product: mail text is sent to the model and is not stored.
- [ ] Hosting, domains, TLS, backups, production secrets, MAIL_TOKEN_KEY.

## Sanctions
- [ ] Load real sanctions lists in production; schedule the download (manual import only in this version).
- [ ] Owner decides the company's own blocked-country list (empty by default).
- [ ] Owner names the sanctions reviewer(s).

## Reference data
- [ ] Load the full UN/LOCODE table in each environment (`pnpm unlocode:import`, see Round 1 report).
- [ ] Confirm exchange rates (no feed; none is guessed).

## Language
- [ ] Native Arabic review of all strings (see the "Later, Arabic" list when it exists).
