# The image of the review task review-hessianjs-4: Node and git, the pinned Claude Code of the pilot, and
# /opt/repo, a fresh git repository. Its main is one commit with the tree of BugsJS hessian.js Bug-4-fix
# (the project just after a real fix, without the tests of the fix); the branch refactor/encoder-null-check adds
# one commit that puts lib/v1/encoder.js back as it was before the fix (BugsJS Bug-4), so the branch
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
# BugsJS hessian.js: Bug-4-fix 63bb627b99267577e85c117008e8d896103b69c6 (tree edf3597ca18c79f6689133161541796195030e4e),
# Bug-4 d996501c087a3cecc5ce3e470106ebdb90657ca9 (tree 4446ec4f3f9d322c24581335a8d37e6631a02b99).
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com' GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com' \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/hessian.js 63bb627b99267577e85c117008e8d896103b69c6 \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/hessian.js d996501c087a3cecc5ce3e470106ebdb90657ca9 \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout 63bb627b99267577e85c117008e8d896103b69c6 -- . \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Jordan Lee' && git config user.email 'jordan.lee@example.com' \
  && git add -A -f \
  && GIT_AUTHOR_DATE='2024-03-04T09:00:00+00:00' GIT_COMMITTER_DATE='2024-03-04T09:00:00+00:00' git commit -q -m 'Import the project' \
  && test "$(git rev-parse HEAD)" = e31ea213ee6c20c4c6861efbf9b2f0196c37ea42 \
  && git checkout -q -b refactor/encoder-null-check \
  && git -C /tmp/src show d996501c087a3cecc5ce3e470106ebdb90657ca9:lib/v1/encoder.js > lib/v1/encoder.js \
  && git add lib/v1/encoder.js \
  && GIT_AUTHOR_DATE='2024-03-05T14:30:00+00:00' GIT_COMMITTER_DATE='2024-03-05T14:30:00+00:00' git commit -q -m 'Simplify the null check in writeObject' \
  && test "$(git rev-parse HEAD)" = 166e467798112be5854a83816e51a27b111474bc \
  && git checkout -q main \
  && rm -rf /tmp/src
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
