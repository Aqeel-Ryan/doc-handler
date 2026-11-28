-- B5: the free-time clocks of a job (port storage, line demurrage and detention) and the return of the empty container with its interchange receipt and deposit.
-- Free days are never guessed: each clock says whether a document or a person gave them. Additive only. Rollback: packages/db/rollback/0123_free_time.down.sql.
CREATE TABLE job_free_time (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  job_id       uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('port_storage', 'demurrage', 'detention')),
  start_event  text NOT NULL CHECK (length(btrim(start_event)) >= 1),
  start_date   date NOT NULL,
  free_days    integer NOT NULL CHECK (free_days BETWEEN 1 AND 365),
  source       text NOT NULL CHECK (source IN ('document', 'entered')),
  source_ref   text,
  set_by       text NOT NULL,
  set_at       timestamptz NOT NULL DEFAULT now(),
  alerted_at   timestamptz,
  escalated_at timestamptz,
  UNIQUE (tenant_id, job_id, kind),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_free_time');
GRANT SELECT, INSERT, UPDATE, DELETE ON job_free_time TO marsa_app;

CREATE TABLE container_return (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  job_id               uuid NOT NULL,
  container_no         text,
  returned_on          date NOT NULL,
  interchange_ref      text NOT NULL CHECK (length(btrim(interchange_ref)) >= 1),
  deposit_amount       numeric CHECK (deposit_amount IS NULL OR deposit_amount >= 0),
  deposit_currency     char(3),
  deposit_refunded_on  date,
  recorded_by          text NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('container_return');
GRANT SELECT, INSERT, UPDATE ON container_return TO marsa_app;
