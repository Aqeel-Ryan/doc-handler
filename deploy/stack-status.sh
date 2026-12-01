#!/usr/bin/env bash
# What is deployed, in one read-only view (Google Cloud has no single "stack" object like a CloudFormation stack; this lists each piece MARSA uses).
#   deploy/stack-status.sh [project] [region]
set -uo pipefail
P=${1:-$(gcloud config get-value project 2>/dev/null)}; R=${2:-me-central1}
h() { printf '\n== %s\n' "$1"; }
h "Project";          gcloud projects describe "$P" --format='value(name,projectId,projectNumber)'
h "Cloud Run services (ready, latest revision, URL)"
gcloud run services list --project "$P" --region "$R" --format='table(metadata.name,status.conditions[0].status:label=READY,status.latestReadyRevisionName:label=REVISION,status.url)'
h "Cloud Run jobs";   gcloud run jobs list --project "$P" --region "$R" --format='table(metadata.name,status.latestCreatedExecution.name:label=LAST_RUN,status.conditions[0].status:label=OK)'
h "Cloud SQL";        gcloud sql instances list --project "$P" --format='table(name,state,databaseVersion,settings.tier,settings.deletionProtectionEnabled:label=DELETE_PROTECTED)'
h "Memorystore Redis"; gcloud redis instances list --project "$P" --region "$R" --format='table(name,state,host,memorySizeGb)'
h "Buckets";          gcloud storage buckets list --project "$P" --format='value(name,location)'
h "Images in the registry"; gcloud artifacts docker images list "$R-docker.pkg.dev/$P/marsa" --format='table(package,tags,update_time)' 2>/dev/null
h "Secrets (names only)"; gcloud secrets list --project "$P" --format='value(name)'
h "Last build";       gcloud builds list --project "$P" --region "$R" --limit 1 --format='table(id,status,createTime)'
