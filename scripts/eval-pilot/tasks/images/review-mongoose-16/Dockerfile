# The image of the review task review-mongoose-16: Node and git, the pinned Claude Code of the pilot, and
# /opt/repo, a fresh git repository. Its main is one commit with the tree of BugsJS mongoose Bug-16-fix
# (the project just after a real fix, without the tests of the fix); the branch perf/delta-early-return adds
# one commit that puts lib/model.js back as it was before the fix (BugsJS Bug-16), so the branch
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
# BugsJS mongoose: Bug-16-fix 786479105fadf28b7bb50a2fd9086170232d3ffe (tree c0762f8cc4f319a7e28bc0f0631600c3e3fbc851),
# Bug-16 1e2f5bc697b399e86f22100d25afd701858f87de (tree fefdde2afa67ee5d512d0fe7194fd787f1a82160).
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com' GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com' \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/mongoose 786479105fadf28b7bb50a2fd9086170232d3ffe \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/mongoose 1e2f5bc697b399e86f22100d25afd701858f87de \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout 786479105fadf28b7bb50a2fd9086170232d3ffe -- . \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Jordan Lee' && git config user.email 'jordan.lee@example.com' \
  && git add -A -f \
  && GIT_AUTHOR_DATE='2024-03-04T09:00:00+00:00' GIT_COMMITTER_DATE='2024-03-04T09:00:00+00:00' git commit -q -m 'Import the project' \
  && test "$(git rev-parse HEAD)" = bb1139835973adf6e7a7b32f2154e7b9c5c550fc \
  && git checkout -q -b perf/delta-early-return \
  && git -C /tmp/src show 1e2f5bc697b399e86f22100d25afd701858f87de:lib/model.js > lib/model.js \
  && git add lib/model.js \
  && GIT_AUTHOR_DATE='2024-03-05T14:30:00+00:00' GIT_COMMITTER_DATE='2024-03-05T14:30:00+00:00' git commit -q -m 'Return early from Model#$__delta when nothing is dirty' \
  && test "$(git rev-parse HEAD)" = 310aa97fc1b27337642ca5041f28a382bc2815e1 \
  && git checkout -q main \
  && rm -rf /tmp/src
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
