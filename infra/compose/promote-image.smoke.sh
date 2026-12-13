#!/usr/bin/env bash
# A local tag store exercises partial publication without contacting Git or Docker.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export GITHUB_SHA=1111111111111111111111111111111111111111 GITHUB_REF_NAME=v1.2.3
export APP="sha256:$(printf '%064d' 1)" COMPUTER="sha256:$(printf '%064d' 2)" UPDATER="sha256:$(printf '%064d' 3)"
git() { printf '%s\trefs/tags/%s\n' "$GITHUB_SHA" "$GITHUB_REF_NAME"; }
docker() {
  case "$3" in
    inspect)
      if [[ "$4" == *@* ]]; then echo "${4##*@}"; return; fi
      if [[ ! -f "$scratch/${4##*/}" ]]; then echo 'manifest unknown' >&2; return 1; fi
      cat "$scratch/${4##*/}" ;;
    create)
      if [[ "${5##*/}" == "${failure:-}" ]]; then return 1; fi
      echo "${6##*@}" > "$scratch/${5##*/}" ;;
    *) return 1 ;;
  esac
}
export scratch
export -f git docker
release_tags=("$GITHUB_REF_NAME" "sha-$GITHUB_SHA" v1.2 latest)
refs=()
declare -A original
for role in app computer updater; do
  for tag in "${release_tags[@]}"; do
    refs+=("$role:$tag")
    original[$role:$tag]="sha256:$(printf '%064d' "$((${#refs[@]} + 3))")"
    echo "${original[$role:$tag]}" > "$scratch/$role:$tag"
  done
done
for ref in "${refs[@]}"; do
  if failure="$ref" bash "$root/.github/actions/publish-image/promote.sh"; then
    echo "Registry write failure on $ref was ignored" >&2; exit 1
  fi
  for target in "${refs[@]}"; do
    [[ "$(< "$scratch/$target")" == "${original[$target]}" ]] || { echo "$target changed after $ref failed" >&2; exit 1; }
  done
done
(source "$root/.github/actions/publish-image/promote.sh")
for role in app computer updater; do
  key="${role^^}"
  for tag in "${release_tags[@]}"; do
    [[ "$(< "$scratch/$role:$tag")" == "${!key}" ]]
  done
done
echo 'Release tag recovery passed.'
