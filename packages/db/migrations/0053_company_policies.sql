-- 0053_company_policies: three owner decisions as company settings with safe defaults (19 Nov 2026). Stored now; each is read by the
-- feature it governs when that feature is built (Inbox, Phase 3), and none changes behaviour today.
--
-- * mail_body_storage: what MARSA keeps of a mail's text. Extracted fields and the snippets they came from are always kept (the audit
--   trail needs them). 'items_only' (default): the full body only for shipment mail that becomes an item. 'on_handover_only': the body is
--   kept only when an item is handed over. 'never': no body is kept. Mail that is not about a shipment is never stored, whatever this says.
-- * ai_sorting_mode: rules sort inbound mail. 'shadow' (default): the model also sorts it, the result is logged next to the rule result
--   for an agreement report, and it changes nothing. 'off': the model does not sort. 'active': the model's choice is used (only the Owner
--   can switch to it, and nothing sets it automatically).
-- * shared_mailboxes_enabled: shared mailboxes may be connected (on for pilots). Needs the Exchange Online application access policy.
-- Rollback: packages/db/rollback/0053_company_policies.down.sql.
ALTER TABLE company_setting
  ADD COLUMN mail_body_storage text NOT NULL DEFAULT 'items_only' CHECK (mail_body_storage IN ('items_only', 'on_handover_only', 'never')),
  ADD COLUMN ai_sorting_mode text NOT NULL DEFAULT 'shadow' CHECK (ai_sorting_mode IN ('off', 'shadow', 'active')),
  ADD COLUMN shared_mailboxes_enabled boolean NOT NULL DEFAULT true;
