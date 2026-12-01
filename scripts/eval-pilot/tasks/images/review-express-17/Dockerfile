# The image of the review task review-express-17: Node and git, the pinned Claude Code of the pilot, and
# /opt/repo, a fresh git repository. Its main is one commit with the tree of BugsJS express Bug-17-fix
# (the project just after a real fix, without the tests of the fix); the branch refactor/view-engine-require adds
# one commit that puts lib/view.js back as it was before the fix (BugsJS Bug-17), so the branch
# brings the bug back. The project's own history is not in the image. Every name, date and message is
# fixed, and the build checks the trees and the hashes that score.json names. Built by
# scripts/eval-pilot/tasks/images/build.sh; needs the network (npm, github.com). No node_modules: the
# agent installs them itself if it wants to run the tests.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# Claude Code of the Agent SDK this repository pins (package.json, @anthropic-ai/claude-agent-sdk 0.3.332).
ARG TARGETARCH
RUN arch="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo arm64)" \
  && npm install -g --no-fund --no-audit "@anthropic-ai/claude-agent-sdk-linux-${arch}@0.3.332" \
  && ln -s "/usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch}/claude" /usr/local/bin/claude \
  && claude --version
# BugsJS express: Bug-17-fix 7446cb4af9d917d1801863116c65fb2fe2da0036 (tree 5cfdf0fcf728d3f2bb21e10747a61f1904af042f),
# Bug-17 c3fb7e5adc1fd40e301ed1e25f0d5b5a393d0295 (tree 5fb08301e9f31edd626bbccd6b467fbafc6a2412).
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com' GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com' \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/express 7446cb4af9d917d1801863116c65fb2fe2da0036 \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/express c3fb7e5adc1fd40e301ed1e25f0d5b5a393d0295 \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout 7446cb4af9d917d1801863116c65fb2fe2da0036 -- . \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Jordan Lee' && git config user.email 'jordan.lee@example.com' \
  && git add -A -f \
  && GIT_AUTHOR_DATE='2024-03-04T09:00:00+00:00' GIT_COMMITTER_DATE='2024-03-04T09:00:00+00:00' git commit -q -m 'Import the project' \
  && test "$(git rev-parse HEAD)" = e01037a635a00e940af2f2b346e1eeac3c1ca2fd \
  && git checkout -q -b refactor/view-engine-require \
  && git -C /tmp/src show c3fb7e5adc1fd40e301ed1e25f0d5b5a393d0295:lib/view.js > lib/view.js \
  && git add lib/view.js \
  && GIT_AUTHOR_DATE='2024-03-05T14:30:00+00:00' GIT_COMMITTER_DATE='2024-03-05T14:30:00+00:00' git commit -q -m 'Inline the view engine lookup' \
  && test "$(git rev-parse HEAD)" = 81c59432e65bd24b4ebf57a5fdff5f40547bc68a \
  && git checkout -q main \
  && rm -rf /tmp/src
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
