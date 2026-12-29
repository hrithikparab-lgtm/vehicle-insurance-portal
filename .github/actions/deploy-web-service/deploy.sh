#!/usr/bin/env bash
# Release a web service to Kubernetes, and go back to the last good release if it is unhealthy.
#
#   deploy.sh release <tag>             run image $IMAGE:<tag>
#   deploy.sh rollback <tag|previous>   run an earlier good release again, with the settings it had
#
# Environment:
#   NAMESPACE, SERVICE    required
#   IMAGE, VALUES_FILE    required for "release"
#   CLUSTER, AWS_REGION   EKS cluster to use; an empty CLUSTER uses the current kubectl context
#   SECRET_ID             Secrets Manager secret with environment variables as flat JSON; may be empty
#   TIMEOUT               longest wait for each step of a release (Render allows 15 minutes to start)
set -euo pipefail

: "${NAMESPACE:?NAMESPACE is required}" "${SERVICE:?SERVICE is required}"
TIMEOUT="${TIMEOUT:-15m}"
CHART="$(cd "$(dirname "$0")" && pwd)/chart"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

k() { kubectl --namespace "$NAMESPACE" "$@"; }
h() { helm --namespace "$NAMESPACE" "$@"; }
fail() { echo "::error::$*"; exit 1; }

load_history() { # fails on anything other than "found" or "no such release"
  if h history "$SERVICE" --max 50 -o json > "$WORK/history" 2> "$WORK/error"; then return 0; fi
  grep -q 'release: not found' "$WORK/error" || { cat "$WORK/error" >&2; fail "Cannot read the release history."; }
  echo '[]' > "$WORK/history"
}

# Revisions that passed their checks, newest first.
good_revisions() {
  jq -r 'map(select(.status == "deployed" or .status == "superseded")) | sort_by(-.revision)[].revision' "$WORK/history"
}
live_revision() { jq -r 'map(select(.status == "deployed")) | max_by(.revision).revision // empty' "$WORK/history"; }
tag_of() { h get values "$SERVICE" --revision "$1" -o json | jq -r '.image.tag'; }

# A run that was cancelled half way leaves the release locked. Runs never overlap, so clear it.
unlock() {
  local status good
  status="$(jq -r 'max_by(.revision).status // empty' "$WORK/history")"
  [[ "$status" == pending-* ]] || return 0
  echo "::warning::An earlier run was interrupted. Cleaning up before this release."
  good="$(good_revisions | head -1)"
  if [[ -n "$good" ]]; then
    h rollback "$SERVICE" "$good" --wait --timeout "$TIMEOUT" > /dev/null
  else
    h uninstall "$SERVICE" --wait --timeout "$TIMEOUT" > /dev/null
  fi
  load_history
}

read_secrets() { # writes chart values holding the environment variables
  echo '{}' > "$WORK/secrets.json"
  [[ -n "${SECRET_ID:-}" ]] || return 0
  aws secretsmanager get-secret-value --secret-id "$SECRET_ID" \
    --query SecretString --output text > "$WORK/secret" || fail "Cannot read secret $SECRET_ID."
  jq -e 'type == "object" and all(to_entries[];
      (.key | test("^[A-Za-z_][A-Za-z0-9_]*$")) and (.value | type | IN("string", "number", "boolean")))' \
    "$WORK/secret" > /dev/null 2>&1 \
    || fail "Secret $SECRET_ID must be flat JSON, such as {\"DATABASE_URL\": \"...\"}."
  # Hide the values if the app ever prints them. Very short ones would blank out ordinary text.
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    jq -r '.[] | tostring | split("\n")[] | rtrimstr("\r") | select(length >= 6) | gsub("%"; "%25") | "::add-mask::" + .' "$WORK/secret"
  fi
  jq '{secretEnv: map_values(tostring)}' "$WORK/secret" > "$WORK/secrets.json"
}

explain() { # <tag>; shows why a release did not start
  local pods="app.kubernetes.io/name in ($SERVICE,$SERVICE-pre-deploy),release-tag=$1"
  echo "::group::Why release $1 failed"
  k get pods -l "$pods" -o wide || true
  k get events --sort-by=.lastTimestamp 2> /dev/null | grep -F "$SERVICE" | tail -15 || true
  k logs -l "$pods" --all-containers --prefix --tail=60 2> /dev/null || true
  k logs -l "$pods" --all-containers --prefix --tail=60 --previous 2> /dev/null || true
  echo "::endgroup::"
}

release() { # <tag>
  local tag="$1" good good_tag
  : "${IMAGE:?IMAGE is required}" "${VALUES_FILE:?VALUES_FILE is required}"
  read_secrets
  load_history
  unlock
  good="$(live_revision)"

  if h upgrade --install "$SERVICE" "$CHART" -f "$VALUES_FILE" -f "$WORK/secrets.json" \
      --set-string "image.repository=$IMAGE" --set-string "image.tag=$tag" \
      --description "Release $tag" --history-max 20 --wait --timeout "$TIMEOUT" > /dev/null; then
    echo "Live release: $tag"
    return 0
  fi

  explain "$tag"
  if [[ -z "$good" ]]; then
    h uninstall "$SERVICE" --wait --timeout "$TIMEOUT" > /dev/null || true
    fail "Release $tag is unhealthy and there is no earlier good release to restore."
  fi
  good_tag="$(tag_of "$good")"
  echo "::warning::Release $tag is unhealthy. Restoring $good_tag."
  if h rollback "$SERVICE" "$good" --wait --timeout "$TIMEOUT" > /dev/null; then
    fail "Release $tag failed its checks. The service is still on $good_tag."
  fi
  fail "Release $tag failed, and restoring $good_tag failed too. The service needs attention now."
}

rollback() { # <tag|previous>
  local wanted="$1" live live_tag="" revision tag
  load_history
  unlock
  live="$(live_revision)"
  [[ -n "$live" ]] || fail "$SERVICE has no live release."
  live_tag="$(tag_of "$live")"
  for revision in $(good_revisions); do
    tag="$(tag_of "$revision")"
    [[ "$tag" != "$live_tag" ]] || continue
    if [[ "$wanted" == previous || "$wanted" == "$tag" ]]; then
      if h rollback "$SERVICE" "$revision" --history-max 20 --wait --timeout "$TIMEOUT" > /dev/null; then
        echo "Live release: $tag"
        return 0
      fi
      explain "$tag"
      h rollback "$SERVICE" "$live" --wait --timeout "$TIMEOUT" > /dev/null \
        || fail "Going back to $tag failed, and restoring $live_tag failed too. The service needs attention now."
      fail "Release $tag did not start. The service is still on $live_tag."
    fi
  done
  [[ "$wanted" != "$live_tag" ]] || { echo "$wanted is already live."; return 0; }
  fail "No earlier good release matches \"$wanted\"."
}

[[ "${2:-}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$ ]] || fail "A release tag is required."
if [[ -n "${CLUSTER:-}" ]]; then
  export KUBECONFIG="$WORK/kubeconfig"
  aws eks update-kubeconfig --name "$CLUSTER" --region "${AWS_REGION:?AWS_REGION is required}" > /dev/null
fi
case "$1" in
  release) release "$2" ;;
  rollback) rollback "$2" ;;
  *) echo "Usage: deploy.sh release <tag> | rollback <tag|previous>"; exit 2 ;;
esac
