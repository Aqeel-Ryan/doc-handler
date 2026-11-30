-- The request MARSA drafts to a supplier about an invoice (supplier_request_draft) can now be worded by an email template (packages/module-workflow/src/email-templates/kinds.ts, kind supplier_request). The draft keeps which template
-- wrote it and, when the template used a required field that had no value, which one: the Send route then refuses until that is put right (the same rule job_message has in its spec). Additive.
-- Rollback: packages/db/rollback/0136_email_template_types.down.sql (refuses while any request records which template wrote it).
ALTER TABLE supplier_request_draft
  ADD COLUMN template jsonb,
  ADD COLUMN blocked_fields text[] NOT NULL DEFAULT '{}';
