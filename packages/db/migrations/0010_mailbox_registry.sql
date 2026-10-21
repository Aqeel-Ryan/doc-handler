-- 0010: lets the mail worker find connected mailboxes across companies. mailbox itself is tenant data
-- under row-level security, so the worker cannot list it without a tenant; this table holds only the
-- two ids (no address, no token). The worker then opens each mailbox inside its own tenant.
CREATE TABLE mailbox_registry (
  mailbox_id  uuid PRIMARY KEY REFERENCES mailbox (id),
  tenant_id   uuid NOT NULL REFERENCES tenant (id)
);
GRANT SELECT, INSERT ON mailbox_registry TO marsa_app;
