-- 0043: a partner quote keeps every charge line it gives (freight, origin local charges, destination charges, with basis and totals), what the
-- partner says is not included or for whose account, and the partner's own warnings about the schedule. The compared price is unchanged.
-- Rollback: packages/db/rollback/0043_quote_charges.down.sql.
ALTER TABLE partner_quote
  ADD COLUMN charges      jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN warnings     jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN charge_notes jsonb NOT NULL DEFAULT '[]';
