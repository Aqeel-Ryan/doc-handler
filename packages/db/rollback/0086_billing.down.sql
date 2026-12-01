-- Rolls back 0086: plans, company plans, the usage meter, manual invoices and the trial erasure log are dropped.
DROP TABLE trial_erasure;
DROP TABLE billing_invoice;
DROP TABLE usage_request;
DROP TABLE tenant_plan;
DROP TABLE plan_module;
DROP TABLE plan;
