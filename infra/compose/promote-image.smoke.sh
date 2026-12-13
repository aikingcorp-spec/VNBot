#!/usr/bin/env bash
# A local tag store exercises partial publication without contacting Git or Docker.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export GITHUB_SHA=1111111111111111111111111111111111111111 GITHUB_REF_NAME=v1.2.3
export APP="sha256:$(printf '%064d' 1)" COMPUTER="sha256:$(printf '%064d' 2)" UPDATER="sha256:$(printf '%064d' 3)"
old="sha256:$(printf '%064d' 4)"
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
for role in app computer updater; do echo "$old" > "$scratch/$role:latest"; done
for role in app updater computer; do
  if failure="$role:latest" bash "$root/.github/actions/publish-image/promote.sh"; then
    echo 'Registry write failure was ignored' >&2; exit 1
  fi
  for image in app computer updater; do
    [[ "$(< "$scratch/$image:latest")" == "$old" ]] || { echo "$image:latest changed after $role failed" >&2; exit 1; }
  done
done
(source "$root/.github/actions/publish-image/promote.sh")
for role in app computer updater; do
  key="${role^^}"
  [[ "$(< "$scratch/$role:latest")" == "${!key}" ]]
done
echo 'Release tag recovery passed.'
