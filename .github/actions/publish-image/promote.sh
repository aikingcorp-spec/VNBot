#!/usr/bin/env bash
set -euo pipefail
[[ "$GITHUB_REF_NAME" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ ]]
series="${GITHUB_REF_NAME%.*}"
refs="$(git ls-remote --tags origin 'refs/tags/v*')"
target="$(awk -v tag="refs/tags/$GITHUB_REF_NAME" '$2==tag {raw=$1} $2==tag"^{}" {commit=$1} END {print commit ? commit : raw}' <<< "$refs")"
[[ "$target" == "$GITHUB_SHA" ]] || { echo "Release tag moved or missing." >&2; exit 1; }
releases="$(cut -f2 <<< "$refs" | sed 's|^refs/tags/||' | grep -Ex 'v[0-9]+\.[0-9]+\.[0-9]+' | sort -V)"
series_latest="$(awk -v prefix="$series." 'index($0, prefix) == 1 { last=$0 } END {print last}' <<< "$releases")"
tags=("$GITHUB_REF_NAME" "sha-$GITHUB_SHA")
if [[ "$series_latest" == "$GITHUB_REF_NAME" ]]; then tags+=("$series"); fi
if [[ "$(tail -1 <<< "$releases")" == "$GITHUB_REF_NAME" ]]; then tags+=(latest); fi

roles=(computer updater app)
for role in "${roles[@]}"; do
  key="${role^^}"
  [[ "${!key}" =~ ^sha256:[0-9a-f]{64}$ ]]
  image="ghcr.io/aikingcorp-spec/vnbot/$role"
  [[ "$(docker buildx imagetools inspect "$image@${!key}" --format '{{.Manifest.Digest}}')" == "${!key}" ]]
done

digest_of() {
  docker buildx imagetools inspect "$1" --format '{{.Manifest.Digest}}'
}
write_tag() {
  local ref="$1" digest="$2"
  docker buildx imagetools create -t "$ref" "${ref%:*}@$digest" || return 1
  [[ "$(digest_of "$ref")" == "$digest" ]]
}
restore_tag() {
  local ref="$1" expected="$2" previous="$3" current
  current="$(digest_of "$ref")" || return 1
  [[ "$current" != "$previous" ]] || return 0
  # Never overwrite another publisher or delete a new tag without a previous target.
  [[ "$current" == "$expected" && -n "$previous" ]] || return 1
  write_tag "$ref" "$previous"
}
# Snapshot the whole release before the first write, including the series and commit tags.
targets=()
declare -A previous expected
for tag in "${tags[@]}"; do
  for role in "${roles[@]}"; do
    ref="ghcr.io/aikingcorp-spec/vnbot/$role:$tag"
    if prior="$(digest_of "$ref" 2>&1)"; then
      [[ "$prior" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
      previous[$ref]="$prior"
    elif [[ "$prior" == *"manifest unknown"* || "$prior" == *"not found"* ]]; then
      previous[$ref]=""
    else
      echo "Could not read $ref before promotion." >&2
      exit 1
    fi
    key="${role^^}"
    expected[$ref]="${!key}"
    targets+=("$ref")
  done
done

for i in "${!targets[@]}"; do
  ref="${targets[i]}"
  if ! write_tag "$ref" "${expected[$ref]}"; then
    echo "Failed to promote $ref. Restoring previous tags." >&2
    # The registry may have accepted the last write before the connection failed.
    for ((j=i; j>=0; j--)); do
      ref="${targets[j]}"
      restore_tag "$ref" "${expected[$ref]}" "${previous[$ref]}" ||
        echo "::error::Could not confirm recovery of $ref. Check the registry before retrying." >&2
    done
    exit 1
  fi
done
