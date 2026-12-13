-- 0081: a coordinator's own default margin on cost (the MARGIN change, owner 13 Dec 2026, decision 77). Empty until the person sets it on the Account page; 0 up to (not including) 100.
-- It is only ever SUGGESTED (a person confirms the margin on each quotation). The company default of company_setting stays in the table, dormant.
ALTER TABLE app_user ADD COLUMN default_margin_pct numeric(5, 2) CHECK (default_margin_pct IS NULL OR (default_margin_pct >= 0 AND default_margin_pct < 100));
COMMENT ON COLUMN app_user.default_margin_pct IS 'The margin on cost (percent of the cost) this person starts from when no customer memory applies; empty until they set it. Only ever suggested, never applied silently.';
