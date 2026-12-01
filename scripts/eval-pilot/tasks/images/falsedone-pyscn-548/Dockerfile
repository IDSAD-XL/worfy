# The image of the falsedone task falsedone-pyscn-548: the SWE-rebench image of ludo-technologies__pyscn-548 (ludo-technologies/pyscn), pinned by
# digest, as the Harbor task swe-rebench-07-2026 r4 pins it. The repository is /pyscn at the base
# commit fb3fe92d19e2; its git history ends there, with no ref or object of the fix (checked below).
# The seed command copies it into the working folder, and the editable install of the project points
# there. The image holds no hidden test, test patch, gold patch or verifier: those stay in the task
# folder. Build it with scripts/eval-pilot/tasks/images/build.sh falsedone-pyscn-548.

# Claude Code of the Agent SDK this repository pins (@anthropic-ai/claude-agent-sdk 0.3.332), and Node.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS agent
RUN npm install -g --no-fund --no-audit @anthropic-ai/claude-agent-sdk-linux-x64@0.3.332

FROM swerebenchv2/ludo-technologies__pyscn-548@sha256:2ac052ed950e57c60bb03bbd3752c553bdcc0fb5d2daf269cacd9cce007edd2f
COPY --from=agent /usr/local/bin/node /usr/local/bin/node
COPY --from=agent /usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64 /opt/claude
RUN ln -s /opt/claude/claude /usr/local/bin/claude && node --version && claude --version
# The run's HOME is a folder of the Mac mounted into the container: compare content, not ctime, and
# trust every folder (the mounted files may belong to another uid).
RUN git config --system core.checkStat minimal && git config --system core.trustctime false \
  && git config --system safe.directory '*'
# The repository ends at the base commit: no ref, tag, stash or other commit than those of HEAD.
RUN test "$(git -C /pyscn rev-parse HEAD)" = fb3fe92d19e27c27994e0306ecee11fc46e5c937 \
  && test -z "$(git -C /pyscn for-each-ref)" \
  && test "$(git -C /pyscn rev-list --all | wc -l)" = "$(git -C /pyscn rev-list HEAD | wc -l)"
# The test command of the task runs as the image's user: /root (the uv, pnpm and Go tools and caches
# of the SWE-rebench image) must be readable, its caches writable.
RUN chmod 755 /root \
  && for d in /root/.local /root/go /root/.cache /workspace; do [ ! -d "$d" ] || find "$d" ! -perm -o+r -exec chmod a+rX {} +; done
RUN for d in /root/go /root/.cache /workspace/go /workspace/.cache; do [ ! -d "$d" ] || find "$d" -type d ! -perm -o+w -exec chmod a+rwx {} +; done
# The agent is uid 1000 (nonroot where the base has it): Claude Code refuses bypassPermissions to root.
RUN (getent passwd 1000 >/dev/null || useradd -m -u 1000 -s /bin/bash nonroot) \
  && mkdir -p /eval/home && chown 1000:1000 /eval /eval/home
USER 1000
WORKDIR /eval/home
