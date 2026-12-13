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
for tag in "${tags[@]}"; do
  for role in "${roles[@]}"; do
    key="${role^^}"
    image="ghcr.io/aikingcorp-spec/vnbot/$role"
    docker buildx imagetools create -t "$image:$tag" "$image@${!key}"
    [[ "$(docker buildx imagetools inspect "$image:$tag" --format '{{.Manifest.Digest}}')" == "${!key}" ]]
  done
done
