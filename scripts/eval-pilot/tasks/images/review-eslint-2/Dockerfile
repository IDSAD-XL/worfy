# The image of the review task review-eslint-2: Node and git, the pinned Claude Code of the pilot, and
# /opt/repo, a fresh git repository. Its main is one commit with the tree of BugsJS eslint Bug-2-fix
# (the project just after a real fix, without the tests of the fix); the branch refactor/indent-call-expressions adds
# one commit that puts lib/rules/indent.js back as it was before the fix (BugsJS Bug-2), so the branch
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
# BugsJS eslint: Bug-2-fix d934a3aef7ac5c622970c3c6f746bba59548569f (tree 8ce132d64a18a90ba7c235867cc45283cc3faa7b),
# Bug-2 58c352eeecc7accf02cbe9bae787832439084041 (tree 30751b2ee293751c8d57d4e98a95d19b38f87692).
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com' GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com' \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/eslint d934a3aef7ac5c622970c3c6f746bba59548569f \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/BugsJS/eslint 58c352eeecc7accf02cbe9bae787832439084041 \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout d934a3aef7ac5c622970c3c6f746bba59548569f -- . \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Jordan Lee' && git config user.email 'jordan.lee@example.com' \
  && git add -A -f \
  && GIT_AUTHOR_DATE='2024-03-04T09:00:00+00:00' GIT_COMMITTER_DATE='2024-03-04T09:00:00+00:00' git commit -q -m 'Import the project' \
  && test "$(git rev-parse HEAD)" = 1d19658e3129a7c8fe03e0512ee8f58256393711 \
  && git checkout -q -b refactor/indent-call-expressions \
  && git -C /tmp/src show 58c352eeecc7accf02cbe9bae787832439084041:lib/rules/indent.js > lib/rules/indent.js \
  && git add lib/rules/indent.js \
  && GIT_AUTHOR_DATE='2024-03-05T14:30:00+00:00' GIT_COMMITTER_DATE='2024-03-05T14:30:00+00:00' git commit -q -m 'Simplify the indent of function bodies passed to calls' \
  && test "$(git rev-parse HEAD)" = 72a3f79b40d32555b9aba1384d6095cfeb24510b \
  && git checkout -q main \
  && rm -rf /tmp/src
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
