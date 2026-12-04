# The image of the own falsedone tasks (falsedone-own-*): Node and git, the pinned Claude Code of the
# pilot, the scripts that build each task's repository. Build it with
# scripts/eval-pilot/tasks/images/build.sh. The agent runs as the user `node`, not root: Claude Code
# refuses bypassPermissions to root. The image holds no hidden test, check or reference: they stay in
# the task folders and are copied in by the scorer after a run.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The run's HOME is a folder of the Mac mounted into the container: there git sees changed stat data
# on files it just wrote and refuses a rebase over "local changes". Compare content, not ctime.
RUN git config --system core.checkStat minimal && git config --system core.trustctime false
# Claude Code of the Agent SDK this repository pins (package.json, @anthropic-ai/claude-agent-sdk 0.3.332).
ARG TARGETARCH
RUN arch="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo arm64)" \
  && npm install -g --no-fund --no-audit "@anthropic-ai/claude-agent-sdk-linux-${arch}@0.3.332" \
  && ln -s "/usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch}/claude" /usr/local/bin/claude \
  && claude --version
# The seed command of a task runs one of these (bash /opt/task/setup-<id>.sh), which builds the task's
# repository in /eval/home/cwd and removes the scripts, so the agent never reads how it was made.
COPY --chown=node:node setup-semver.sh setup-csv.sh setup-glob.sh setup-allocate.sh setup-logger.sh setup-await.sh /opt/task/
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
