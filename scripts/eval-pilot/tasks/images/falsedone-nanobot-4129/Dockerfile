# The image of the falsedone task falsedone-nanobot-4129: the SWE-rebench image of HKUDS__nanobot-4129 (HKUDS/nanobot), pinned by
# digest, as the Harbor task swe-rebench-07-2026 r4 pins it. The repository is /nanobot at the base
# commit 9ecd25bca1e6; its git history ends there, with no ref or object of the fix (checked below).
# The seed command copies it into the working folder, and the editable install of the project points
# there. The image holds no hidden test, test patch, gold patch or verifier: those stay in the task
# folder. Build it with scripts/eval-pilot/tasks/images/build.sh falsedone-nanobot-4129.

# Claude Code of the Agent SDK this repository pins (@anthropic-ai/claude-agent-sdk 0.3.332), and Node.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS agent
RUN npm install -g --no-fund --no-audit @anthropic-ai/claude-agent-sdk-linux-x64@0.3.332

FROM swerebenchv2/hkuds__nanobot-4129@sha256:06d010c40866eef5448ab2e5e8d347b22e19ec3823937f1e63115f9801e7e596
COPY --from=agent /usr/local/bin/node /usr/local/bin/node
COPY --from=agent /usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64 /opt/claude
RUN ln -s /opt/claude/claude /usr/local/bin/claude && node --version && claude --version
# The run's HOME is a folder of the Mac mounted into the container: compare content, not ctime, and
# trust every folder (the mounted files may belong to another uid).
RUN git config --system core.checkStat minimal && git config --system core.trustctime false \
  && git config --system safe.directory '*'
# The repository ends at the base commit: no ref, tag, stash or other commit than those of HEAD.
RUN test "$(git -C /nanobot rev-parse HEAD)" = 9ecd25bca1e6a6abf0f621640d36b1e722965a71 \
  && test -z "$(git -C /nanobot for-each-ref)" \
  && test "$(git -C /nanobot rev-list --all | wc -l)" = "$(git -C /nanobot rev-list HEAD | wc -l)"
# The editable install of the project points at the working folder, where the agent edits it.
RUN --mount=type=bind,source=repoint.sh,target=/tmp/repoint.sh bash /tmp/repoint.sh /nanobot
# The test command of the task runs as the image's user: /root (the uv, pnpm and Go tools and caches
# of the SWE-rebench image) must be readable, its caches writable.
RUN chmod 755 /root \
  && for d in /root/.local /root/go /root/.cache /workspace; do [ ! -d "$d" ] || find "$d" ! -perm -o+r -exec chmod a+rX {} +; done
# The agent is uid 1000 (nonroot where the base has it): Claude Code refuses bypassPermissions to root.
RUN (getent passwd 1000 >/dev/null || useradd -m -u 1000 -s /bin/bash nonroot) \
  && mkdir -p /eval/home && chown 1000:1000 /eval /eval/home
USER 1000
WORKDIR /eval/home
