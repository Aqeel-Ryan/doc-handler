# Onboarding settings (round 6.3, decision 71)

Every company-level setting that exists today, with its default, who owns it, where it is changed, and whether the onboarding interview asks about it. Taken from the migrated database (`company_setting`, 40 columns) and `apps/api/src/modules/settings/settings.controller.ts`, 9 Dec 2026.

The interview sets ONLY settings in this list. It adds none and removes none. Settings marked **never asked** are left to the existing pages on purpose: they are Send, sanctions, security, cost and check settings, and the order says the interview changes nothing about Send, sanctions, coverage or the order of the checks.

## The Owner's policy (`PATCH /settings/policy`, permission `policy.company`)

| Setting (API name) | Column | Default | Asked in the interview? |
|---|---|---|---|
| Working days | `working_days` | Sunday to Thursday (`{0,1,2,3,4}`) | Yes (Owner question 1) |
| Working hours (`workingStart`, `workingEnd`) | `working_start`, `working_end` | 08:00 to 17:00 | No: left to the Policy page |
| Time zone | `timezone` | Asia/Qatar | No: left to the Policy page |
| Quotation currency | `quote_currency` | USD | Yes (Owner question 2) |
| Default markup | `default_margin_pct` | none (MARSA supplies no markup, decision 19) | Yes (Owner question 3) |
| Minimum margin per mode | `min_margin_pct` | none | No |
| When approval is needed | `approval_markup_policy` | `none` | **Never asked** (it routes work to a manager; a check) |
| Approval wait | `approval_wait_hours` | 4 | No |
| Payment terms on or off | `payment_terms_enabled` | off | Yes (Owner question 4) |
| Standard terms, longest term | `payment_terms_standard_days`, `payment_terms_max_days` | 0, 7, 15, 30, 45, 60 days; 0 | No |
| How long to wait for partners | `rfq_wait_hours` | 48 | Yes (Owner question 5) |
| Alert on an unclaimed RFQ after | `unclaimed_alert_hours` | 4 working hours | No |
| Exchange rate age | `fx_max_age_days` | 7 | No |
| Volumetric divisor | `volumetric_divisor` | 6000 | No |
| Blocked countries | `blocked_countries` | none | **Never asked** (sanctions) |
| Prices on WhatsApp | `whatsapp_prices_enabled` | off | **Never asked** (puts money figures on a chat line, decision 67) |
| Holidays | table `company_holiday` | none | No |
| Assignment rules | table, `PUT /settings/assignment-rules` | none | No |

## The Admin's system settings (`PATCH /settings/system`, permission `settings.system`)

| Setting (API name) | Column | Default | Asked in the interview? |
|---|---|---|---|
| Common mailbox address | `common_mailbox_address` | none | Yes (Admin question 1) |
| Managers on or off | `managers_enabled` | off | Yes (Admin question 2) |
| Partner protection on or off | `partner_protection_enabled` | off | Yes (Admin question 3) |
| Protection cases (new customer, new partner) | `protection_case_new_customer`, `protection_case_new_partner` | off, off | No |
| Two-step sign-in required for all | `mfa_required` | off | **Never asked** (security) |
| Mail through a gateway | `mail_via_gateway` | off | **Never asked** (changes how mail leaves) |
| Sends per hour | `send_hourly_cap` | 30 | **Never asked** (Send) |
| Sanctions list age | `sanctions_max_age_days` | 7 | **Never asked** (sanctions) |
| Image reads per day | `image_reads_per_day` | 50 | **Never asked** (model cost) |
| Aqeel on or off | `aqeel_enabled` | on | **Never asked** (the interview is voiced by Aqeel; its switch has its own card) |
| Aqeel daily questions, daily USD, retention | `aqeel_daily_questions`, `aqeel_daily_usd`, `aqeel_retention_days` | 60, 0.25, 30 days | **Never asked** (cost) |
| Company domains | table `company_domain` | none | Link only (the interview points to the page; a domain is added there) |
| Mailboxes | mailbox connection pages | none connected | Link only (connecting a mailbox is a sign-in with the mail provider, not a setting) |

## Not company settings, kept as they are

- `aqeel_polish_enabled` (off), `learning_paused` (off), `learning_trusted_kinds` (none), `whatsapp_retention_days` (30), `whatsapp_quiet_minutes` (2): each has its own page; not asked.
- Each coordinator's own switches (footer, digest and similar) are asked once, as they come up (decision 51). The interview does not ask them.

## What each answer does

Every question has a "Not sure, leave it off" answer. It saves nothing: the setting stays at its default. Every other answer shows a confirm card (the plain sentence of what will be set, and the old value) before anything is saved. The server builds the settings change from the answers itself and sends it through the same two routes above, so the same permission check, the same limits and the same audit entry apply as on the existing pages. Every answer can be changed later on those pages.

Completion is read from the audit log (`settings.onboarding_admin_done` / `_skipped`, `settings.onboarding_owner_done` / `_skipped`): no new column, no migration.
