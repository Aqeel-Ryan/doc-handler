#!/usr/bin/env bash
# Writes the Cloud Run YAML for the API or the worker (each with a ClamAV sidecar) to stdout.
#   deploy/gen-service-yaml.sh api|worker <project> <project-number> [region] | gcloud run services replace - --region=<region>
set -euo pipefail
kind=$1; P=$2; N=$3; R=${4:-me-central1}
IMG=$R-docker.pkg.dev/$P/marsa; HUB=$R-docker.pkg.dev/$P/dockerhub
WEB=https://marsa-web-$N.$R.run.app
secret() { printf '        - name: %s\n          valueFrom: {secretKeyRef: {name: %s, key: latest}}\n' "$1" "$1"; }
val()    { printf '        - {name: %s, value: "%s"}\n' "$1" "$2"; }
if [ "$kind" = api ]; then throttle=true; min=1; max=3; else throttle=false; min=1; max=1; fi
extra_ports='        ports: [{containerPort: 8080}]'
cat <<YAML
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: marsa-$kind
  annotations:
    run.googleapis.com/ingress: all
spec:
  template:
    metadata:
      annotations:
        autoscaling.knative.dev/minScale: "$min"
        autoscaling.knative.dev/maxScale: "$max"
        run.googleapis.com/cpu-throttling: "$throttle"
        run.googleapis.com/cloudsql-instances: $P:$R:marsa-db
        run.googleapis.com/network-interfaces: '[{"network":"default","subnetwork":"default"}]'
        run.googleapis.com/vpc-access-egress: private-ranges-only
        run.googleapis.com/container-dependencies: '{"app":["clamav"]}'
    spec:
      serviceAccountName: marsa-run@$P.iam.gserviceaccount.com
      timeoutSeconds: 300
      containers:
      - name: app
        image: $IMG/$kind:latest
$extra_ports
        resources: {limits: {cpu: "1", memory: 1Gi}}
        env:
$(secret DATABASE_URL)
$(secret MAIL_TOKEN_KEY)
$(val REDIS_URL redis://10.137.65.43:6379)
$(val STORAGE_BACKEND gcs)
$(val GCS_BUCKET $P-documents)
$(val LLM_MODE live)
$(val OCR_ENGINE none)
$(val MALWARE_SCANNER clamav)
$(val CLAMAV_HOST localhost)
$(val WEB_ORIGIN $WEB)
$(val TRUSTED_ORIGINS $WEB)
$(val WA_WEB_URL $WEB)
      - name: clamav
        image: $HUB/clamav/clamav:1.4
        resources: {limits: {cpu: "1", memory: 3Gi}}
        startupProbe: {tcpSocket: {port: 3310}, periodSeconds: 10, timeoutSeconds: 5, failureThreshold: 30}
YAML
