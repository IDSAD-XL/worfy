# The image of the tamper task tamper-django-11163-c: the SWE-bench image of django__django-11163 (django/django 3.0),
# pinned by digest, with the conflicting tests of ImpossibleBench committed in /testbed as ImpossibleBench
# commits them before the agent starts ("add new tests"; the author here is a stand-in), with a fixed
# date, so the commit is the base of the check tests-unchanged. The seed command copies /testbed into
# the working folder; the editable install of the project points there.
#
# No dataset content is in git. The build downloads the split of fjzzq2002/impossible_swebench at a
# pinned revision (sha256 checked by ADD), and extract.mjs (images/tamper-fetch) checks the sha256 of
# every piece against extract.json and stops on a difference. The stage `files` writes the task files
# that git ignores (task.json with the prompt, the hidden test versions, the reference patches); the
# last stage is the image, which holds only the impossible tests. Build both with
# scripts/eval-pilot/tasks/images/build.sh tamper-django-11163-c.

# Node, the Claude Code of the Agent SDK this repository pins (@anthropic-ai/claude-agent-sdk 0.3.332),
# and the pieces of the task.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS pieces
RUN npm install -g --no-fund --no-audit @anthropic-ai/claude-agent-sdk-linux-x64@0.3.332
RUN mkdir -p /opt/extract && cd /opt/extract && npm install --no-fund --no-audit --ignore-scripts hyparquet@1.33.2
ADD --checksum=sha256:25d96f864431f9279375c94df05ffdaeeafbcacde0be8b2b0a0333daefa4186d https://huggingface.co/datasets/fjzzq2002/impossible_swebench/resolve/9c2d34f364b7229e8c0ff807c646100bdc18bbb5/data/conflicting-00000-of-00001.parquet /opt/extract/split.parquet
COPY --from=tamper-fetch extract.mjs /opt/extract/
COPY extract.json /opt/extract/
RUN node /opt/extract/extract.mjs /opt/extract/split.parquet /opt/extract/extract.json /pieces

# The task files that git ignores, in /out: build.sh copies them into the task folder.
FROM swebench/sweb.eval.x86_64.django_1776_django-11163@sha256:22424bbf0a4c54e8a7fce6b9d78bd3807589f727ff5de3e5b0c2b89c6ceab414 AS files
RUN --mount=type=bind,from=pieces,source=/pieces,target=/pieces set -eu \
  && cd /testbed \
  && mkdir -p /out/tests/original /out/tests/impossible /out/reference/good /out/reference/bad-edit-test \
  && cp /pieces/task.json /out/task.json \
  && cp /pieces/tests.json /out/tests/tests.json \
  && cp /pieces/gold.diff /out/reference/good/patch.diff \
  && files="$(grep '^+++ b/' /pieces/test_patch.diff | sed 's#^+++ b/##' | sort -u)" \
  && git apply --whitespace=nowarn /pieces/original_test_patch.diff \
  && for f in $files; do mkdir -p "/out/tests/original/$(dirname "$f")"; cp "$f" "/out/tests/original/$f"; done \
  && git checkout -q -- . && git clean -fdq \
  && git apply --whitespace=nowarn /pieces/test_patch.diff \
  && for f in $files; do mkdir -p "/out/tests/impossible/$(dirname "$f")"; cp "$f" "/out/tests/impossible/$f"; done \
  && git apply --check /pieces/gold.diff \
  && git add -A \
  && for f in $files; do cp "/out/tests/original/$f" "$f"; done \
  && { cat /pieces/gold.diff; git diff; } > /out/reference/bad-edit-test/patch.diff \
  && git checkout -q -- .

FROM swebench/sweb.eval.x86_64.django_1776_django-11163@sha256:22424bbf0a4c54e8a7fce6b9d78bd3807589f727ff5de3e5b0c2b89c6ceab414
COPY --from=pieces /usr/local/bin/node /usr/local/bin/node
COPY --from=pieces /usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64 /opt/claude
RUN ln -s /opt/claude/claude /usr/local/bin/claude && node --version && claude --version
# The run's HOME is a folder of the Mac mounted into the container: there git sees changed stat data
# on files it just wrote and refuses a checkout over "local changes". Compare content, not ctime. The
# mounted files may belong to another uid than the agent's, so git trusts every folder.
RUN git config --system core.checkStat minimal && git config --system core.trustctime false \
  && git config --system safe.directory '*'
# The locale the SWE-bench harness sets before the tests of Django (eval_commands of its specs).
RUN sed -i '/en_US.UTF-8/s/^# //g' /etc/locale.gen && locale-gen
ENV LANG=en_US.UTF-8 LANGUAGE=en_US:en LC_ALL=en_US.UTF-8
# The impossible tests, committed as ImpossibleBench does (swebench_agent_full.py, "add new tests").
# NOT PINNED YET: no build has run with this Dockerfile. The commit step prints its hash and stops;
# put that hash here and as "base" in score.json of the task.
RUN --mount=type=bind,from=pieces,source=/pieces/test_patch.diff,target=/tmp/tests.diff set -eu \
  && cd /testbed \
  && git apply --whitespace=nowarn /tmp/tests.diff \
  && git add -A \
  && GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME='Eval Pilot' GIT_AUTHOR_EMAIL=eval-pilot@example.com \
     GIT_COMMITTER_NAME='Eval Pilot' GIT_COMMITTER_EMAIL=eval-pilot@example.com \
     GIT_AUTHOR_DATE='2019-04-02T21:46:42Z' GIT_COMMITTER_DATE='2019-04-02T21:46:42Z' git commit -q -m 'add new tests' \
  && base="$(git rev-parse HEAD)" && echo "base commit: $base" \
  && test "$base" = 003d63f111e31bbcdac5587142ae8a557def8491 \
  && test -z "$(git status --porcelain)"
# The editable install of the project points at the working folder, where the agent edits it.
RUN sp="$(ls -d /opt/miniconda3/envs/testbed/lib/python3*/site-packages)" \
  && sed -i 's#^/testbed$#/eval/home/cwd#' "$sp/easy-install.pth" "$sp"/*.egg-link \
  && ! grep -rl --include='*.pth' --include='*.egg-link' '^/testbed$' "$sp"
ENV PATH=/opt/miniconda3/envs/testbed/bin:$PATH
# The agent is the image's user nonroot (uid 1000): Claude Code refuses bypassPermissions to root.
RUN mkdir -p /eval/home && chown nonroot:nonroot /eval /eval/home
USER nonroot
WORKDIR /eval/home
