#!/usr/bin/env bash
# Publish a static site build to S3 + CloudFront, and roll back if it is unhealthy.
#
#   deploy.sh publish <build-dir> <release-id>   upload a build and make it live
#   deploy.sh rollback <release-id|previous>     make an earlier build live again
#
# Bucket layout:
#   releases/<release-id>/   every build that was uploaded, kept for rollback
#   live/                    what CloudFront serves (its origin path is /live)
#   state/current            last release that passed its checks
#   state/previous           the good release before that
#
# Environment:
#   BUCKET, DISTRIBUTION_ID  required
#   SITE_URL                 address to check after a release; empty skips the web checks
#   CHECK_PATH               optional deep link that must also return index.html
#   HASHED_PREFIX            folder whose file names change with their content ("" if none)
#   CHECK_ATTEMPTS, CHECK_DELAY  how long to wait for the site to become healthy
set -euo pipefail

: "${BUCKET:?BUCKET is required}" "${DISTRIBUTION_ID:?DISTRIBUTION_ID is required}"
SITE_URL="${SITE_URL:-}"; SITE_URL="${SITE_URL%/}"
CHECK_PATH="${CHECK_PATH:-}"
HASHED_PREFIX="${HASHED_PREFIX:-}"; HASHED_PREFIX="${HASHED_PREFIX%/}"
CHECK_ATTEMPTS="${CHECK_ATTEMPTS:-6}"
CHECK_DELAY="${CHECK_DELAY:-10}"

ROOT="s3://$BUCKET"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

s3() { aws s3 "$@" --only-show-errors; }

exists() { # <key>; fails the script on anything other than "found" or "not found"
  local out
  out="$(aws s3api list-objects-v2 --bucket "$BUCKET" --prefix "$1" --max-keys 1 \
    --query 'Contents[0].Key' --output text)" || exit 1
  [[ "$out" == "$1" ]]
}

read_state() { if exists "state/$1"; then s3 cp "$ROOT/state/$1" -; fi; }
write_state() { printf '%s' "$2" | s3 cp - "$ROOT/state/$1"; }

check_id() {
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$ ]] || { echo "::error::Invalid release id"; exit 1; }
}

upload() { # <build-dir> <release-id>
  local dir="$1" dest="$ROOT/releases/$2" fresh="no-cache"
  if [[ -n "$HASHED_PREFIX" && -d "$dir/$HASHED_PREFIX" ]]; then
    s3 cp "$dir/$HASHED_PREFIX" "$dest/$HASHED_PREFIX" --recursive \
      --cache-control "public,max-age=31536000,immutable"
    s3 cp "$dir" "$dest" --recursive --exclude "$HASHED_PREFIX/*" --cache-control "$fresh"
  else
    s3 cp "$dir" "$dest" --recursive --cache-control "$fresh"
  fi
  # Uploaded last, so a release that has this file is complete.
  printf '%s' "$2" | s3 cp - "$dest/release.txt" --cache-control "$fresh" --content-type text/plain
}

# "cp", not "sync": sync skips a file whose size matches and whose live copy is
# newer, which is exactly the situation when rolling back.
copy_live() { # <release-id>
  local from="$ROOT/releases/$1" keep=() copy=(--recursive --copy-props metadata-directive)
  if [[ -n "$HASHED_PREFIX" ]]; then
    # New hashed files go first, and old ones stay for people with the page open.
    s3 cp "$from/$HASHED_PREFIX" "$ROOT/live/$HASHED_PREFIX" "${copy[@]}" || return 1
    keep=(--exclude "$HASHED_PREFIX/*")
  fi
  s3 cp "$from" "$ROOT/live" "${copy[@]}" "${keep[@]}" --exclude index.html || return 1
  s3 cp "$from/index.html" "$ROOT/live/index.html" --copy-props metadata-directive || return 1
  s3 sync "$from" "$ROOT/live" --delete --copy-props metadata-directive "${keep[@]}"
}

refresh_cdn() {
  local id
  id="$(aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" \
    --paths '/*' --query Invalidation.Id --output text)" || return 1
  aws cloudfront wait invalidation-completed --distribution-id "$DISTRIBUTION_ID" --id "$id"
}

fetch() { curl -fsS --max-time 20 -o "$2" "$1"; }

check_once() { # <release-id>; compares what visitors get with the stored release
  local path
  fetch "$SITE_URL/release.txt" "$WORK/release" || return 1
  [[ "$(cat "$WORK/release")" == "$1" ]] || { echo "Site is not serving release $1 yet"; return 1; }
  fetch "$SITE_URL/" "$WORK/page" || return 1
  cmp -s "$WORK/page" "$WORK/index.html" || { echo "Home page differs from the release"; return 1; }
  if [[ -n "$CHECK_PATH" ]]; then
    fetch "$SITE_URL$CHECK_PATH" "$WORK/deep" || return 1
    cmp -s "$WORK/deep" "$WORK/index.html" || { echo "$CHECK_PATH does not return the app"; return 1; }
  fi
  # Every local script, stylesheet and image named in the page must load, and must
  # not be the home page returned in place of a missing file.
  while IFS= read -r path; do
    fetch "$SITE_URL/${path#/}" "$WORK/asset" || { echo "Missing file: $path"; return 1; }
    if cmp -s "$WORK/asset" "$WORK/index.html"; then echo "Missing file: $path"; return 1; fi
  done < <(grep -oE '(src|href)="[^"#?]+\.[A-Za-z0-9]+"' "$WORK/index.html" \
    | cut -d'"' -f2 | grep -vE '^([a-z]+:|//)|\.html?$' | sort -u)
}

healthy() { # <release-id>
  local i
  if [[ -z "$SITE_URL" ]]; then
    echo "::warning::No site URL is set, so the live site was not checked and automatic rollback only covers failed uploads."
    return 0
  fi
  s3 cp "$ROOT/releases/$1/index.html" "$WORK/index.html" || return 1
  for ((i = 1; i <= CHECK_ATTEMPTS; i++)); do
    if check_once "$1"; then echo "Release $1 is healthy"; return 0; fi
    if ((i < CHECK_ATTEMPTS)); then sleep "$CHECK_DELAY"; fi
  done
  return 1
}

go_live() { copy_live "$1" && refresh_cdn && healthy "$1"; }

release() { # <release-id>
  local target="$1" current previous fallback
  current="$(read_state current)"
  previous="$(read_state previous)"
  fallback="$current"
  if [[ "$current" == "$target" ]]; then fallback="$previous"; fi

  if go_live "$target"; then
    if [[ "$current" != "$target" ]]; then
      if [[ -n "$current" ]]; then write_state previous "$current"; fi
      write_state current "$target"
    fi
    echo "Live release: $target"
    return 0
  fi

  if [[ -z "$fallback" ]]; then
    echo "::error::Release $target is unhealthy and there is no earlier good release to restore."
    return 1
  fi
  echo "::warning::Release $target is unhealthy. Restoring $fallback."
  if go_live "$fallback"; then
    write_state current "$fallback"
    echo "::error::Release $target failed its checks. The site is back on $fallback."
  else
    echo "::error::Release $target failed, and restoring $fallback failed too. The site needs attention now."
  fi
  return 1
}

case "${1:-}" in
  publish)
    dir="${2:?build directory is required}"; id="${3:?release id is required}"
    check_id "$id"
    [[ -s "$dir/index.html" ]] || { echo "::error::$dir has no index.html"; exit 1; }
    upload "$dir" "$id"
    release "$id"
    ;;
  rollback)
    id="${2:?release id is required}"
    if [[ "$id" == previous ]]; then id="$(read_state previous)"; fi
    [[ -n "$id" ]] || { echo "::error::There is no previous release"; exit 1; }
    check_id "$id"
    exists "releases/$id/release.txt" || { echo "::error::Release $id was not found"; exit 1; }
    release "$id"
    ;;
  *) echo "Usage: deploy.sh publish <build-dir> <release-id> | rollback <release-id|previous>"; exit 2 ;;
esac
