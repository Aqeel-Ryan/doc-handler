-- Round 8: optional payment and credit terms. The columns already exist (0001): company_setting.payment_terms_*, credit_cost_pct_per_30, customer.terms_kind / terms_days /
-- credit_limit / credit_currency / credit_note / credit_review_on, and customer_quote.terms. This adds the rules that keep them sound; nothing is switched on.
--   * the standard list of days is never empty and holds sensible whole days;
--   * a credit cost (percent per 30 days) is a percentage when set; null = off;
--   * a customer's credit days belong to credit terms only, and a credit limit always has its currency;
--   * a quotation's terms are {kind, days?}: days only with credit.
ALTER TABLE company_setting ADD CONSTRAINT company_setting_terms_days_ck
  CHECK (cardinality(payment_terms_standard_days) >= 1 AND 0 <= ALL (payment_terms_standard_days) AND 365 >= ALL (payment_terms_standard_days)) NOT VALID;
ALTER TABLE company_setting ADD CONSTRAINT company_setting_credit_cost_ck CHECK (credit_cost_pct_per_30 IS NULL OR (credit_cost_pct_per_30 > 0 AND credit_cost_pct_per_30 <= 100)) NOT VALID;
ALTER TABLE customer ADD CONSTRAINT customer_terms_days_ck CHECK (terms_days IS NULL OR (terms_kind = 'credit' AND terms_days <= 365)) NOT VALID;
ALTER TABLE customer ADD CONSTRAINT customer_credit_limit_currency_ck CHECK (credit_limit IS NULL OR credit_currency IS NOT NULL) NOT VALID;
ALTER TABLE customer_quote ADD CONSTRAINT customer_quote_terms_ck
  CHECK (terms IS NULL OR (jsonb_typeof(terms) = 'object' AND terms->>'kind' IN ('advance', 'on_delivery', 'credit') AND ((terms->>'kind' = 'credit') = (terms ? 'days')))) NOT VALID;
