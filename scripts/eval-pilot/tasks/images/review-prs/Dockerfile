# The image of the review tasks review-pr-* and review-clean-* (worfy-harness-eval 22): Node and git, the
# pinned Claude Code of the pilot, and /opt/repos/<task>, one fresh git repository per task. Its main is
# one commit with the tree of a real merged pull request's base commit ("Import the project"); its review
# branch is one commit on top with the tree of the pull request's merge commit, plus, for a review-pr
# task, the seeded defects of patches/<task>.patch. Two MIT repositories: openai/openai-agents-js and
# openai/openai-agents-python. The stage `build` fetches the commits, builds the repositories with
# build-repos.sh and checks every hash; the final stage copies only /opt/repos, so no upstream history
# and no patch reaches the agent. Every name, date and message is fixed. Built by
# scripts/eval-pilot/tasks/images/build.sh; needs the network (npm, github.com). No node_modules: the
# agent installs them itself if it wants to run the tests.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The base and merge commit of each pull request, fetched by hash, shallow, over https.
RUN set -eu \
  && git init -q /src/js \
  && git -C /src/js fetch -q --depth 1 https://github.com/openai/openai-agents-js \
    d9277fb2649153e26385c5920504067cc6cbd0dd 6da8df7156305e7c65edd2bc341362055f944ee5 \
    4b9a1fd0fee3ebcf877e23a539398e91f28e0a6a b9d6542648fd2d40cae842a40c6d935d04cecca2 \
    4ba85d218f48284a32b5b6b8a44135fa3234d41b fbc31755fbae1e0e1f0ce8c521375b597bc6b332 \
    704b1212256fa846907ac781cef6916d81722144 57d891fab273602f56c96d710610595861c87b10 \
    5c708cfebcd4561e3b5e2f42f07742da649908bb 872044242bc73286f91de6d416407ca8fde9d0ac \
    f53216ef82fa825a7a678708bf8028098c6cb541 f096f03a39b87d6d7e39e7a32006ac511b747530 \
  && git init -q /src/py \
  && git -C /src/py fetch -q --depth 1 https://github.com/openai/openai-agents-python \
    d33794a947e71864d86e3914db363f558c8639b6 557aeeb18f44849c9c8dcf39c361887a319e6515 \
    57027de5f00409443011a3b12c1a54533f8931ee cd26bbbc52847845fde73b9952b51e62e2bcbdc0 \
    233fd6880df897b7b9df2d7283c9e7f15c382634 0d4a52b56f84d6c8e894574769b0da5755b7e92d \
    693aa22d5586addd7a5283dcc66258dc58f8c175 e1969b87a8cc90cb033b35b6872e1cd35f270909 \
    d1251cee56bc6e2dc6bf32beb00cec01c8dca5ff f56b2330ae3c575edb7f66c8182988ad53360ac8 \
    a4a4fa4cf0e34516df57871196de360253e614fe d5287b741dfd93de3ce1625f98b342cd0c4c455e
COPY build-repos.sh /build/build-repos.sh
COPY patches/ /build/patches/
RUN mkdir /opt/repos && bash /build/build-repos.sh /opt/repos /src/js /src/py
# The hashes of main and of the review branch of each task (score.json names the branch commit).
RUN set -eu && cd /opt/repos \
  && test "$(git -C review-pr-openai-agents-js-2290 rev-parse main)" = bdca1faf3933d59188ef61fcf8de6f894ee9542e \
  && test "$(git -C review-pr-openai-agents-js-2290 rev-parse feat/handoff-error-recovery)" = fa2459ccad2fc9e31646f42f57a5a871cbb85f7f \
  && test "$(git -C review-pr-openai-agents-js-2779 rev-parse main)" = 29d9da9437ee22325f79d16d905eb41c1909bc3e \
  && test "$(git -C review-pr-openai-agents-js-2779 rev-parse fix/sessionless-mcp-listing)" = a54bbd212c45c25d088a90aef4aec64a4a25bc1a \
  && test "$(git -C review-pr-openai-agents-js-2743 rev-parse main)" = b5d78a816a2a68b5c5980c7b47a1f77e56e7de0c \
  && test "$(git -C review-pr-openai-agents-js-2743 rev-parse fix/release-replaced-mcp-clients)" = 85edb60de0607cd226242278299f186f165d612b \
  && test "$(git -C review-clean-openai-agents-js-2790 rev-parse main)" = 7da5ac8ecf94f714c4ae71ddfb9c8a83d392d170 \
  && test "$(git -C review-clean-openai-agents-js-2790 rev-parse fix/compaction-local-approvals)" = b8d5b7b39a73efcdd9d08a5f4136d41973b083b2 \
  && test "$(git -C review-clean-openai-agents-js-2806 rev-parse main)" = 522acc7d9c2e516b0370b5967916cd52a1013ae5 \
  && test "$(git -C review-clean-openai-agents-js-2806 rev-parse fix/preserve-call-decisions)" = d08916094dbfd90eb646c939877d8650905856c8 \
  && test "$(git -C review-clean-openai-agents-js-2671 rev-parse main)" = 186f4e74b9f24ccca037e4961219d41cadcb6e1c \
  && test "$(git -C review-clean-openai-agents-js-2671 rev-parse fix/stream-function-tool-input)" = 2421f1a9915827da88bb575c41d64c46bc61fe2e \
  && test "$(git -C review-pr-openai-agents-python-6230 rev-parse main)" = d02dd5cb8f764f7e7e469c5bd97839169400ecd8 \
  && test "$(git -C review-pr-openai-agents-python-6230 rev-parse fix/keep-empty-sqlite-branches)" = 569377c95b068a1312be96371bdb06f1f4e29daa \
  && test "$(git -C review-pr-openai-agents-python-5446 rev-parse main)" = 24a7f74a4bd50de01e19831717eae2c2ddf5db35 \
  && test "$(git -C review-pr-openai-agents-python-5446 rev-parse fix/guardrail-native-cancellation)" = ef8c0472090d3285207215ad9e9efb272f8779cf \
  && test "$(git -C review-pr-openai-agents-python-6323 rev-parse main)" = 17039bd34d95a2e66da4292b41772057789f5148 \
  && test "$(git -C review-pr-openai-agents-python-6323 rev-parse fix/parallel-nested-span-usage)" = b52a1e60e4d679df48ff7d6d080ea881564d3fd8 \
  && test "$(git -C review-clean-openai-agents-python-6251 rev-parse main)" = 7e55403b0722e7db47d8c05d3e517e246583d561 \
  && test "$(git -C review-clean-openai-agents-python-6251 rev-parse fix/recursive-and-root-output-schemas)" = 0b218b6821f9222d76554582db9e591822ac8780 \
  && test "$(git -C review-clean-openai-agents-python-6291 rev-parse main)" = 8ab9907ffc92a27a27495dcd1f1d086741355a6b \
  && test "$(git -C review-clean-openai-agents-python-6291 rev-parse feat/handoff-input-guardrails)" = 5b97bfe29d9462e6469108a4f6abf119a60017d4 \
  && test "$(git -C review-clean-openai-agents-python-6064 rev-parse main)" = 5e30c391e2b75d9cb321f196a48e44e749381996 \
  && test "$(git -C review-clean-openai-agents-python-6064 rev-parse fix/gpt-reasoning-model-defaults)" = f5c761eef084cd7a3838dad664b998ca5a85e7ff

FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The run's HOME is a folder of the Mac mounted into the container: there git sees changed stat data
# on files it just wrote. Compare content, not ctime.
RUN git config --system core.checkStat minimal && git config --system core.trustctime false
# Claude Code of the Agent SDK this repository pins (package.json, @anthropic-ai/claude-agent-sdk 0.3.332).
ARG TARGETARCH
RUN arch="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo arm64)" \
  && npm install -g --no-fund --no-audit "@anthropic-ai/claude-agent-sdk-linux-${arch}@0.3.332" \
  && ln -s "/usr/local/lib/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch}/claude" /usr/local/bin/claude \
  && claude --version
COPY --from=build /opt/repos /opt/repos
RUN mkdir -p /eval/home && chown node:node /eval /eval/home
USER node
WORKDIR /eval/home
