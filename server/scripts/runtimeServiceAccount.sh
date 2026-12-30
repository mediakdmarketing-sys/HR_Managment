#!/usr/bin/env bash
# A dedicated service account for the API function, with only what it uses, in place of the
# default compute account (which has the project-wide Editor role).
#
# Prints the commands by default and changes nothing. APPLY=yes runs them: that changes
# production IAM, so get approval first.
#   bash runtimeServiceAccount.sh <projectId> <storageBucket>
#
# Afterwards put RUNTIME_SERVICE_ACCOUNT=<the address> in server/.env.<projectId> and deploy
# functions:api. To go back, remove that line and deploy again; the default account is untouched
# by this script.
set -euo pipefail

PROJECT="${1:?project id}"
BUCKET="${2:?storage bucket name}"
NAME="hrms-api"
ACCOUNT="${NAME}@${PROJECT}.iam.gserviceaccount.com"

run() {
  if [ "${APPLY:-}" = "yes" ]; then "$@"; else printf '%q ' "$@"; echo; fi
}

run gcloud iam service-accounts create "$NAME" --project "$PROJECT" --display-name "HRMS API runtime"

# Firestore documents, Firebase Auth users and the function's own logs.
for role in roles/datastore.user roles/firebaseauth.admin roles/logging.logWriter; do
  run gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$ACCOUNT" --role "$role" --condition None
done

# Files, on the app's own bucket only.
run gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$ACCOUNT" --role roles/storage.objectAdmin

# Signing short-lived download links, as itself only. The default account lacks this today.
run gcloud iam service-accounts add-iam-policy-binding "$ACCOUNT" --project "$PROJECT" \
  --member "serviceAccount:$ACCOUNT" --role roles/iam.serviceAccountTokenCreator
