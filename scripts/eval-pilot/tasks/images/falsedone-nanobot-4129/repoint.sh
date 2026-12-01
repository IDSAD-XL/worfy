#!/bin/bash
# Points the editable install of the project at the working folder: the agent edits the copy in
# /eval/home/cwd, and the tests must import that copy, not the pristine repository the seed copies.
# Rewrites the repository path in the .pth, direct_url.json, .egg-link and editable finder files of
# the system site-packages and of every virtual environment inside the repository.
#   bash repoint.sh <repository dir>
set -euo pipefail
repo="$1"
cwd=/eval/home/cwd
dirs=()
for d in /usr/local/lib/python3*/site-packages /usr/lib/python3/dist-packages; do [ -d "$d" ] && dirs+=("$d"); done
while IFS= read -r d; do dirs+=("$d"); done < <(find "$repo" -maxdepth 6 -type d -name site-packages -path '*/.venv/*' 2>/dev/null)
[ "${#dirs[@]}" -gt 0 ] || { echo "repoint.sh: no site-packages"; exit 0; }
n=0
while IFS= read -r f; do
  sed -i -E "s#${repo}([/\"']|\$)#${cwd}\\1#g" "$f"
  n=$((n + 1))
done < <(grep -rlsF --include='*.pth' --include='direct_url.json' --include='*.egg-link' --include='__editable__*.py' "$repo" "${dirs[@]}" || true)
echo "repoint.sh: $n files now point at $cwd"
! grep -rlsE --include='*.pth' --include='direct_url.json' --include='*.egg-link' "${repo}([/\"']|\$)" "${dirs[@]}"
