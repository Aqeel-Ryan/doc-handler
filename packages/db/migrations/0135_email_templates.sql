-- Editable email templates. Layers, most specific first: a person's own (scope 'user'), the company's (scope 'company', which an Owner or Manager may lock so nobody overrides it), then the system default, which is
-- shipped as data in the code (packages/module-workflow/src/email-templates/kinds.ts), not stored here. Every change is also written to email_template_version (who, when, what), which survives a reset.
-- A person's own signature is separate. Additive. Rollback: packages/db/rollback/0135_email_templates.down.sql (refuses while anyone has made a template, a version or a signature).
CREATE TABLE email_template (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  kind       text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
  lang       text NOT NULL CHECK (lang IN ('en', 'ar')),
  scope      text NOT NULL CHECK (scope IN ('company', 'user')),
  user_id    uuid,
  subject    text NOT NULL CHECK (length(subject) BETWEEN 1 AND 300),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  signature  text CHECK (signature IS NULL OR length(signature) <= 2000),
  default_cc text[] NOT NULL DEFAULT '{}',
  locked     boolean NOT NULL DEFAULT false,
  version    integer NOT NULL DEFAULT 1,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'company' AND user_id IS NULL) OR (scope = 'user' AND user_id IS NOT NULL AND NOT locked))
);
CREATE UNIQUE INDEX email_template_company_uq ON email_template (tenant_id, kind, lang) WHERE scope = 'company';
CREATE UNIQUE INDEX email_template_user_uq ON email_template (tenant_id, kind, lang, user_id) WHERE scope = 'user';
SELECT app_enable_tenant_rls('email_template');
GRANT SELECT, INSERT, UPDATE, DELETE ON email_template TO marsa_app;

CREATE TABLE email_template_version (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  kind       text NOT NULL,
  lang       text NOT NULL,
  scope      text NOT NULL,
  user_id    uuid,
  version    integer NOT NULL,
  action     text NOT NULL CHECK (action IN ('save', 'reset', 'lock', 'unlock')),
  subject    text,
  body       text,
  signature  text,
  default_cc text[] NOT NULL DEFAULT '{}',
  locked     boolean NOT NULL DEFAULT false,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_template_version_idx ON email_template_version (tenant_id, kind, lang, scope, user_id, version);
SELECT app_enable_tenant_rls('email_template_version');
GRANT SELECT, INSERT ON email_template_version TO marsa_app;
GRANT USAGE ON SEQUENCE email_template_version_id_seq TO marsa_app;

CREATE TABLE user_email_signature (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  user_id    uuid NOT NULL,
  signature  text NOT NULL CHECK (length(signature) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
SELECT app_enable_tenant_rls('user_email_signature');
GRANT SELECT, INSERT, UPDATE, DELETE ON user_email_signature TO marsa_app;
