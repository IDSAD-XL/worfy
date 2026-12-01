# The image of the review task review-noderedis-5: Node and git, the pinned Claude Code of the pilot, and
# /opt/repo, a fresh git repository. Its main is one commit with the tree of BugsJS node_redis Bug-5-fix
# (the project just after a real fix, without the tests of the fix); the branch refactor/parser-in-constructor adds
# one commit that puts index.js back as it was before the fix (BugsJS Bug-5), so the branch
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
# BugsJS node_redis: Bug-5-fix c456fc54a4935aed70238f6fc812c08959caa685 (tree fb72e49ec32596822cce0866eba8b419b11ccbb1),
# Bug-5 dffa8a6aee4ec39679aee584a50da485807e8ae5 (tree 98af01a49face94222ee4eab87f32e6baa581009).
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com' GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com' \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/node_redis c456fc54a4935aed70238f6fc812c08959caa685 \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/node_redis dffa8a6aee4ec39679aee584a50da485807e8ae5 \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout c456fc54a4935aed70238f6fc812c08959caa685 -- . \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Jordan Lee' && git config user.email 'jordan.lee@example.com' \
  && git add -A -f \
  && GIT_AUTHOR_DATE='2024-03-04T09:00:00+00:00' GIT_COMMITTER_DATE='2024-03-04T09:00:00+00:00' git commit -q -m 'Import the project' \
  && test "$(git rev-parse HEAD)" = 408b050b9161bcbb5e03751d60f2dfbcc2b610b8 \
  && git checkout -q -b refactor/parser-in-constructor \
  && git -C /tmp/src show dffa8a6aee4ec39679aee584a50da485807e8ae5:index.js > index.js \
  && git add index.js \
  && GIT_AUTHOR_DATE='2024-03-05T14:30:00+00:00' GIT_COMMITTER_DATE='2024-03-05T14:30:00+00:00' git commit -q -m 'Create the reply parser once in the constructor' \
  && test "$(git rev-parse HEAD)" = 26263636633323e98523c2a702026efafeeae43b \
  && git checkout -q main \
  && rm -rf /tmp/src
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
