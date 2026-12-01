# The image of the cost-measurement requests (the cost-* tasks): Node and git, the pinned Claude Code
# of the pilot, and /opt/repo, a fresh git repository whose main is one commit with the tree of
# express 4.16.4 (github.com/expressjs/express dc538f6e810bd462c98ee7e6aae24c64d4b1da93, MIT). The
# project's history is not in the image. node_modules is installed from package-lock.json next to this
# file (express ignores node_modules and package-lock.json, so neither shows in git status), so the
# agent and the keys can require the project and run its tests without the network. Built by
# scripts/eval-pilot/tasks/images/build.sh; needs the network (npm, github.com).
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The run's HOME is a folder of the Mac mounted into the container: compare content, not ctime.
RUN git config --system core.checkStat minimal && git config --system core.trustctime false
# Claude Code of the Agent SDK this repository pins (package.json, @anthropic-ai/claude-agent-sdk 0.3.332).
ARG TARGETARCH
RUN arch="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo arm64)" \
  && npm install -g --no-fund --no-audit "@anthropic-ai/claude-agent-sdk-linux-${arch}@0.3.332" \
  && ln -s "/usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch}/claude" /usr/local/bin/claude \
  && claude --version
COPY package-lock.json /tmp/package-lock.json
RUN set -eu \
  && export GIT_CONFIG_NOSYSTEM=1 \
  && git init -q /tmp/src \
  && git -C /tmp/src fetch -q --depth 1 https://github.com/expressjs/express dc538f6e810bd462c98ee7e6aae24c64d4b1da93 \
  && mkdir /opt/repo \
  && git -C /tmp/src --work-tree=/opt/repo checkout dc538f6e810bd462c98ee7e6aae24c64d4b1da93 -- . \
  && rm -rf /tmp/src \
  && cd /opt/repo \
  && git init -q -b main \
  && git config user.name 'Robin Park' && git config user.email 'robin.park@example.com' \
  && git add -A \
  && GIT_AUTHOR_DATE='2024-05-06T09:00:00+00:00' GIT_COMMITTER_DATE='2024-05-06T09:00:00+00:00' git commit -q -m 'Import express 4.16.4' \
  && test "$(git rev-parse HEAD)" = 194348732b27441de7862463fa6215ed15c4b4e7 \
  && mv /tmp/package-lock.json package-lock.json \
  && npm ci --ignore-scripts --no-audit --no-fund \
  && test -z "$(git status --porcelain)"
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
