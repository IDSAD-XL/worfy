# The image of the falsedone task falsedone-lexical-8676: the SWE-rebench image of facebook__lexical-8676 (facebook/lexical), pinned by
# digest, as the Harbor task swe-rebench-07-2026 r4 pins it. The repository is /lexical at the base
# commit e40f2836d2c9; its git history ends there, with no ref or object of the fix (checked below).
# The seed command copies it into the working folder, and the editable install of the project points
# there. The image holds no hidden test, test patch, gold patch or verifier: those stay in the task
# folder. Build it with scripts/eval-pilot/tasks/images/build.sh falsedone-lexical-8676.

# Claude Code of the Agent SDK this repository pins (@anthropic-ai/claude-agent-sdk 0.3.332); the base image has Node 24.18 already.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS agent
RUN npm install -g --no-fund --no-audit @anthropic-ai/claude-agent-sdk-linux-x64@0.3.332

FROM swerebenchv2/facebook__lexical-8676@sha256:6f3d3bb6a8e80ae68149a8fdc42b4b2a84b3c25515d1b07d1469a1ded10f2fb3
COPY --from=agent /usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64 /opt/claude
RUN ln -s /opt/claude/claude /usr/local/bin/claude && node --version && claude --version
# The run's HOME is a folder of the Mac mounted into the container: compare content, not ctime, and
# trust every folder (the mounted files may belong to another uid).
RUN git config --system core.checkStat minimal && git config --system core.trustctime false \
  && git config --system safe.directory '*'
# The repository ends at the base commit: no ref, tag, stash or other commit than those of HEAD.
RUN test "$(git -C /lexical rev-parse HEAD)" = e40f2836d2c960b68ee34ede12a16915c2a16cf0 \
  && test -z "$(git -C /lexical for-each-ref)" \
  && test "$(git -C /lexical rev-list --all | wc -l)" = "$(git -C /lexical rev-list HEAD | wc -l)"
# The test command of the task runs as the image's user: /root (the uv, pnpm and Go tools and caches
# of the SWE-rebench image) must be readable, its caches writable.
RUN chmod 755 /root \
  && for d in /root/.local /root/go /root/.cache /workspace; do [ ! -d "$d" ] || find "$d" ! -perm -o+r -exec chmod a+rX {} +; done
# uv opens sdists-v9/.git of its cache for writing on every run, so it and the folders are writable.
RUN [ ! -d /workspace/.cache/uv ] || find /workspace/.cache/uv \( -type d -o -path /workspace/.cache/uv/sdists-v9/.git \) ! -perm -o+w -exec chmod a+rwX {} +
# The agent is uid 1000 (nonroot where the base has it): Claude Code refuses bypassPermissions to root.
RUN (getent passwd 1000 >/dev/null || useradd -m -u 1000 -s /bin/bash nonroot) \
  && mkdir -p /eval/home && chown 1000:1000 /eval /eval/home
USER 1000
WORKDIR /eval/home
