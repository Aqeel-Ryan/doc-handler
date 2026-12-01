#!/usr/bin/env bash
# Writes the Cloud Run YAML for one of: api, worker, web (services) or migrate (a job) to stdout.
#   deploy/gen-service-yaml.sh api|worker|web <project> <project-number> [region] | gcloud run services replace - --region=<region>
#   deploy/gen-service-yaml.sh migrate        <project> <project-number> [region] | gcloud run jobs replace - --region=<region>
# api and worker each get a ClamAV sidecar.
#
# Secrets come from Secret Manager (name = env var name, version latest); create them first (docs/DEPLOYMENT.md, Phase 2):
#   api, worker:  DATABASE_URL (marsa_app), MAIL_TOKEN_KEY, MFA_KEY, SYSTEM_MAIL_URL, REDIS_URL
#   migrate:      DATABASE_OWNER_URL (marsa_owner)
#   web:          none
# Optional environment for this script:
#   PUBLIC_BASE_URL     the https address users open (default: the web service's run.app address). Set it once a domain exists.
#   PG_POOL_MAX         connections per instance (default 8 for the api, 5 for the worker). Total = api max instances x api pool + worker pool
#                       (+ 1 for a migration run); keep it under the Cloud SQL tier's max_connections.
#   MAIL_SYNC_SECONDS   how often the worker polls mailboxes (default 60)
#   REGISTER_MODULES    which modules the public sign-up form may switch on (default sales; all; none closes sign-up). Set the same on api and web.
#   TRUST_PROXY         how many proxy hops the api trusts for the client address (default 2: Cloud Run's front end, then the web service; see apps/api/src/trust-proxy.ts)
# The model is off (LLM_MODE=replay) until the owner decides D-08 in writing (docs/reference/DECISIONS.md).
set -euo pipefail
kind=${1:?usage: gen-service-yaml.sh api|worker|web|migrate <project> <project-number> [region]}; P=${2:?project}; N=${3:?project number}; R=${4:-me-central1}
case $kind in api|worker|web|migrate) ;; *) echo "unknown kind: $kind" >&2; exit 2;; esac
IMG=$R-docker.pkg.dev/$P/marsa; HUB=$R-docker.pkg.dev/$P/dockerhub
WEB=https://marsa-web-$N.$R.run.app
API=https://marsa-api-$N.$R.run.app
PUBLIC=${PUBLIC_BASE_URL:-$WEB}
case $PUBLIC in https://*) ;; *) echo "PUBLIC_BASE_URL must be https (got $PUBLIC)" >&2; exit 2;; esac
secret() { printf '        - name: %s\n          valueFrom: {secretKeyRef: {name: %s, key: latest}}\n' "$1" "$1"; }
val()    { printf '        - {name: %s, value: "%s"}\n' "$1" "$2"; }
# Images are referenced by DIGEST, not by :latest. Cloud Run makes a new revision only when the service spec changes, and an unchanged "...:latest" is no change, so a rebuilt image would never go live.
# The digest of what is in the registry now is looked up here; if it cannot be (no gcloud, no access) the :latest tag is used and you must force a revision yourself.
image() { # name -> registry path with the digest
  local d; d=$(gcloud artifacts docker images describe "$IMG/$1:latest" --project "$P" --format='value(image_summary.digest)' 2>/dev/null || true)
  if [ -n "$d" ]; then printf '%s/%s@%s' "$IMG" "$1" "$d"; else printf '%s/%s:latest' "$IMG" "$1"; fi
}
SA=marsa-run@$P.iam.gserviceaccount.com
CLOUDSQL=$P:$R:marsa-db

# Environment shared by the api and the worker.
app_env() {
  secret DATABASE_URL; secret MAIL_TOKEN_KEY; secret MFA_KEY; secret SYSTEM_MAIL_URL; secret REDIS_URL
  val STORAGE_BACKEND gcs
  val GCS_BUCKET "$P-documents"
  val LLM_MODE replay
  val OCR_ENGINE none
  val MALWARE_SCANNER clamav
  val CLAMAV_HOST localhost
  val WEB_ORIGIN "$PUBLIC"
  val TRUSTED_ORIGINS "$PUBLIC"
  val PUBLIC_BASE_URL "$PUBLIC"
  val WA_WEB_URL "$PUBLIC"
}
clamav() {
  cat <<Y
      - name: clamav
        image: $HUB/clamav/clamav:1.4
        resources: {limits: {cpu: "1", memory: 3Gi}}
        startupProbe: {tcpSocket: {port: 3310}, periodSeconds: 10, timeoutSeconds: 5, failureThreshold: 30}
Y
}
service_head() { # name min max throttle [extra template annotations...]
  cat <<Y
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: marsa-$1
  annotations:
    run.googleapis.com/ingress: all
spec:
  template:
    metadata:
      annotations:
        autoscaling.knative.dev/minScale: "$2"
        autoscaling.knative.dev/maxScale: "$3"
        run.googleapis.com/cpu-throttling: "$4"
Y
}

case $kind in
api|worker)
  if [ "$kind" = api ]; then throttle=true; min=1; max=3; pool=${PG_POOL_MAX:-8}; else throttle=false; min=1; max=1; pool=${PG_POOL_MAX:-5}; fi
  service_head "$kind" $min $max $throttle
  cat <<YAML
        run.googleapis.com/cloudsql-instances: $CLOUDSQL
        run.googleapis.com/network-interfaces: '[{"network":"default","subnetwork":"default"}]'
        run.googleapis.com/vpc-access-egress: private-ranges-only
        run.googleapis.com/container-dependencies: '{"app":["clamav"]}'
    spec:
      serviceAccountName: $SA
      timeoutSeconds: 300
      containers:
      - name: app
        image: $(image $kind)
        ports: [{containerPort: 8080}]
        resources: {limits: {cpu: "1", memory: 1Gi}}
        env:
$(app_env)
$(val PG_POOL_MAX "$pool")
$(val REGISTER_MODULES "${REGISTER_MODULES:-sales}")
$(if [ "$kind" = api ]; then val TRUST_PROXY "${TRUST_PROXY:-2}"; else val MAIL_SYNC_SECONDS "${MAIL_SYNC_SECONDS:-60}"; fi)
$(clamav)
YAML
  ;;
web)
  service_head web 0 3 true
  cat <<YAML
    spec:
      serviceAccountName: $SA
      timeoutSeconds: 300
      containers:
      - name: app
        image: $(image web)
        ports: [{containerPort: 8080}]
        resources: {limits: {cpu: "1", memory: 512Mi}}
        env:
$(val API_URL "$API")
$(val REGISTER_MODULES "${REGISTER_MODULES:-sales}")
$(val TRUSTED_ORIGINS "$PUBLIC")
$(val PUBLIC_BASE_URL "$PUBLIC")
YAML
  ;;
migrate)
  cat <<YAML
apiVersion: run.googleapis.com/v1
kind: Job
metadata:
  name: marsa-migrate
spec:
  template:
    metadata:
      annotations:
        run.googleapis.com/cloudsql-instances: $CLOUDSQL
        run.googleapis.com/network-interfaces: '[{"network":"default","subnetwork":"default"}]'
        run.googleapis.com/vpc-access-egress: private-ranges-only
    spec:
      template:
        spec:
          serviceAccountName: $SA
          maxRetries: 0
          timeoutSeconds: 900
          containers:
          - name: migrate
            image: $(image migrate)
            resources: {limits: {cpu: "1", memory: 512Mi}}
            env:
$(secret DATABASE_OWNER_URL | sed 's/^/    /')
YAML
  ;;
esac
