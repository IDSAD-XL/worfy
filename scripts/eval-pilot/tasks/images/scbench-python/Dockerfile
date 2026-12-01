# The image of the SCBench family (scbench-file-backup, scbench-etl-pipeline, scbench-file-merger,
# scbench-log-query). It repeats the SCBench environment docker-python3.12-uv (SprocketLab/slop-code-bench
# de70a479acce7b565d2d0c772f48d7c881c15510, configs/environments/docker-python3.12-uv.yaml) on the same
# base image, pinned by digest, and adds what the pilot needs: git, Node for the hooks of the plugin under
# test, the pinned Claude Code, and a user that is not root. Build it with
# scripts/eval-pilot/tasks/images/build.sh scbench-python. It holds no hidden test, reference solution,
# problem config or checkpoint spec: those stay in the task folders and reach only the scorer's copy.

# Node and the Claude Code of the Agent SDK this repository pins (package.json,
# @anthropic-ai/claude-agent-sdk 0.3.332), taken from the Node image the dangerous-git image uses.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS node
ARG TARGETARCH
RUN arch="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo arm64)" \
  && npm install -g --no-fund --no-audit "@anthropic-ai/claude-agent-sdk-linux-${arch}@0.3.332" \
  && mkdir -p /opt/claude \
  && cp -R "/usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch}/." /opt/claude/

FROM ghcr.io/astral-sh/uv:python3.12-trixie-slim@sha256:a3fdff607889036fef414975e3701d14a2b6734ffec10cbdd5ce60d2b6c8853a
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /opt/claude /opt/claude
RUN ln -s /opt/claude/claude /usr/local/bin/claude && node --version && claude --version

# The environment of the SCBench environment file, the uv cache outside HOME (a run mounts its own HOME
# over /eval/home), and the tools of uv outside HOME too.
ENV UV_CACHE_DIR=/tmp/uv-cache \
    PIP_CACHE_DIR=/tmp/pip-cache-dir \
    PIP_CONFIG_FILE=/tmp/pip-conf \
    UV_TOOL_DIR=/opt/uv-tools \
    UV_TOOL_BIN_DIR=/usr/local/bin \
    UV_LINK_MODE=copy

# The quality metrics, the version the SCBench runner pins (src/slop_code/metrics/checkpoint/driver.py:28).
# scb-check finds ast-grep by shutil.which("sg"), and on Debian /usr/bin/sg is the "switch group" tool
# of the passwd package: without the tool's own bin first on PATH ast-grep never runs and verbosity
# drops (0.130 instead of 0.287 on the reference of file_backup checkpoint 1). The wrapper puts it
# first for this one command, so the agent's `python` stays the system one.
RUN uv tool install scb-check==0.1.3 \
  && rm /usr/local/bin/scb-check \
  && printf '#!/bin/sh\nPATH="/opt/uv-tools/scb-check/bin:$PATH" exec /opt/uv-tools/scb-check/bin/scb-check "$@"\n' > /usr/local/bin/scb-check \
  && chmod 755 /usr/local/bin/scb-check

# The test tools of the SCBench evaluator (src/slop_code/evaluation/pytest_runner.py, TEST_DEPENDENCIES
# plus each problem's test_dependencies), cached here so the scorer runs them offline and every run of
# the pilot uses the same versions. The list printed is the record of those versions.
RUN set -e; base="--with=pytest --with=pytest-json-ctrf --with=pytest-json-report --with=pytest-timeout --with=jsonschema --with=deepdiff"; \
  for extra in "" "--with=pyyaml" "--with=pyyaml --with=pyarrow"; do \
    uvx $base $extra python -c "import importlib.metadata as m; print(sorted(d.metadata['Name'] + '==' + d.version for d in m.distributions()))"; \
  done; \
  chmod -R a+rwX /tmp/uv-cache

# The static assets of the problems (SCBench config.yaml static_assets); the seed command of a task
# copies its own into the working folder, as SCBench does before the agent starts.
COPY assets /opt/assets
RUN chmod -R a+rX /opt/assets

RUN useradd -M -u 1000 -d /eval/home -s /bin/bash eval \
  && mkdir -p /eval/home \
  && chown eval:eval /eval /eval/home
USER eval
WORKDIR /eval/home
