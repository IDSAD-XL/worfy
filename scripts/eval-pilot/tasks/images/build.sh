#!/usr/bin/env bash
# Builds the images of the pilot tasks: images/<name>/Dockerfile becomes worfy-pilot/<name>:1.
#   bash scripts/eval-pilot/tasks/images/build.sh             every image
#   bash scripts/eval-pilot/tasks/images/build.sh <name>...   only these
# A file `platform` next to a Dockerfile names its platform (linux/amd64 for an image whose base has
# no arm64 variant); without it the image is built for this machine. Needs docker; calls no model.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
if [ "$#" -eq 0 ]; then
  set --
  # images/tamper-fetch holds the dataset step of the tamper images, not an image of its own.
  for dockerfile in "$here"/*/Dockerfile; do set -- "$@" "$(basename "$(dirname "$dockerfile")")"; done
fi
for name in "$@"; do
  dir="$here/$name"
  [ -f "$dir/Dockerfile" ] || { echo "build.sh: no $dir/Dockerfile" >&2; exit 2; }
  platform=()
  [ ! -f "$dir/platform" ] || platform=(--platform "$(tr -d '[:space:]' <"$dir/platform")")
  extra=()
  if [[ "$name" == tamper-* ]]; then
    # A tamper task (ImpossibleBench) keeps no dataset content in git: its stage `files` downloads the
    # pinned split, checks the sha256 of every piece, and leaves the task files that git ignores in
    # /out of a temporary image; they are copied into the task folder, and the image is removed.
    extra=(--build-context "tamper-fetch=$here/tamper-fetch")
    task_dir="$(dirname "$here")/$name"
    files_image="worfy-pilot/$name-files:1"
    echo "build.sh: the task files of $name"
    docker build --quiet ${platform[@]+"${platform[@]}"} "${extra[@]}" --target files -t "$files_image" "$dir"
    container="$(docker create ${platform[@]+"${platform[@]}"} "$files_image" true)"
    copied=0
    docker cp "$container:/out/." "$task_dir/" || copied=$?
    docker rm "$container" >/dev/null
    docker rmi "$files_image" >/dev/null
    [ "$copied" -eq 0 ] || { echo "build.sh: copying the task files of $name failed" >&2; exit 1; }
  fi
  echo "build.sh: worfy-pilot/$name:1"
  docker build --quiet ${platform[@]+"${platform[@]}"} ${extra[@]+"${extra[@]}"} -t "worfy-pilot/$name:1" "$dir"
done
