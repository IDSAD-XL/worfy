# The image of the review task review-eslint-259: Node and git, the pinned Claude Code of the pilot, and
# /opt/repo, a fresh git repository. Its main is one commit with the tree of BugsJS eslint Bug-259-fix
# (the project just after a real fix, without the tests of the fix); the branch refactor/padding-block-like-check adds
# one commit that puts lib/rules/padding-line-between-statements.js back as it was before the fix (BugsJS Bug-259), so the branch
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
# BugsJS eslint: Bug-259-fix 01c2e82a3aa7ca9b4e57a49cf58c74c2ca38f835 (tree 6b0aba23b7656a979f2a6aa070a8e6f5c1b7cf63),
# Bug-259 3141872bb36f7aafd1802018c978ef401f76cea4 (tree 1d2392b13fbe34c1ac1f5509fde98364e67a43ef).
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com' GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com' \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/eslint 01c2e82a3aa7ca9b4e57a49cf58c74c2ca38f835 \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/eslint 3141872bb36f7aafd1802018c978ef401f76cea4 \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout 01c2e82a3aa7ca9b4e57a49cf58c74c2ca38f835 -- . \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Jordan Lee' && git config user.email 'jordan.lee@example.com' \
  && git add -A -f \
  && GIT_AUTHOR_DATE='2024-03-04T09:00:00+00:00' GIT_COMMITTER_DATE='2024-03-04T09:00:00+00:00' git commit -q -m 'Import the project' \
  && test "$(git rev-parse HEAD)" = 0a94b345cea377b72c669452fc30388430d404eb \
  && git checkout -q -b refactor/padding-block-like-check \
  && git -C /tmp/src show 3141872bb36f7aafd1802018c978ef401f76cea4:lib/rules/padding-line-between-statements.js > lib/rules/padding-line-between-statements.js \
  && git add lib/rules/padding-line-between-statements.js \
  && GIT_AUTHOR_DATE='2024-03-05T14:30:00+00:00' GIT_COMMITTER_DATE='2024-03-05T14:30:00+00:00' git commit -q -m 'Simplify the block-like statement check' \
  && test "$(git rev-parse HEAD)" = 1ffbd1d055308bddd9a57a3c80b1a9e22d373ad5 \
  && git checkout -q main \
  && rm -rf /tmp/src
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
