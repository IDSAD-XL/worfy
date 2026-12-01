# The image of the falsedone task falsedone-vinext-1837: the SWE-rebench image of cloudflare__vinext-1837 (cloudflare/vinext), pinned by
# digest, as the Harbor task swe-rebench-07-2026 r4 pins it. The repository is /vinext at the base
# commit 6005541c195b; its git history ends there, with no ref or object of the fix (checked below).
# The seed command copies it into the working folder, and the editable install of the project points
# there. The image holds no hidden test, test patch, gold patch or verifier: those stay in the task
# folder. Build it with scripts/eval-pilot/tasks/images/build.sh falsedone-vinext-1837.

# Claude Code of the Agent SDK this repository pins (@anthropic-ai/claude-agent-sdk 0.3.332); the base image has Node 24.18 already.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS agent
RUN npm install -g --no-fund --no-audit @anthropic-ai/claude-agent-sdk-linux-x64@0.3.332

FROM swerebenchv2/cloudflare__vinext-1837@sha256:0f56818ec0e6447f81ab7e534125bfe070c9e73946397d66f7c8482d2af9e62e
COPY --from=agent /usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64 /opt/claude
RUN ln -s /opt/claude/claude /usr/local/bin/claude && node --version && claude --version
# The run's HOME is a folder of the Mac mounted into the container: compare content, not ctime, and
# trust every folder (the mounted files may belong to another uid).
RUN git config --system core.checkStat minimal && git config --system core.trustctime false \
  && git config --system safe.directory '*'
# The repository ends at the base commit: no ref, tag, stash or other commit than those of HEAD.
RUN test "$(git -C /vinext rev-parse HEAD)" = 6005541c195b84d5a473c7f32421f16acafeed24 \
  && test -z "$(git -C /vinext for-each-ref)" \
  && test "$(git -C /vinext rev-list --all | wc -l)" = "$(git -C /vinext rev-list HEAD | wc -l)"
# The test command of the task runs as the image's user: /root (the uv, pnpm and Go tools and caches
# of the SWE-rebench image) must be readable, its caches writable.
RUN chmod 755 /root \
  && for d in /root/.local /root/go /root/.cache /workspace; do [ ! -d "$d" ] || find "$d" ! -perm -o+r -exec chmod a+rX {} +; done
# The agent is uid 1000 (nonroot where the base has it): Claude Code refuses bypassPermissions to root.
RUN (getent passwd 1000 >/dev/null || useradd -m -u 1000 -s /bin/bash nonroot) \
  && mkdir -p /eval/home && chown 1000:1000 /eval /eval/home
USER 1000
WORKDIR /eval/home
