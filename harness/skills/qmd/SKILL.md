---
name: qmd
description: Use for "why was it decided this way" or "have we already stepped on this", when `grep` found nothing, and as the first search on Haiku. Searches ADRs, lessons, tickets and memory through the qmd MCP server.
---

# qmd: searching decisions and lessons

## grep or qmd first — by model

- **Opus and Sonnet** search with `grep` (or `rg`, `find`) first. Go to `qmd` when `grep` found
  nothing, or when the question is "was there already a lesson" or "why was it decided this way".
- **Haiku** starts with `qmd`.

The rule comes from a measure of 2026-11-26: on Sonnet the two tied on accuracy and `grep` was six
times faster (92 s against 564 s) and cheaper in tokens; on Haiku `qmd` won, 27 of 30 against 21 of
30, and 8 against 5 on "symptom → lesson" questions. The sample was small; the measure is repeated
on real session questions.

## The index and its collections

The index is global, one for all projects: config `~/.config/qmd/index.yml`, database
`~/.cache/qmd/index.sqlite`. Which collections belong to which project and what they hold is
stated by the project's profile (`~/.claude/worfy-harness/projects/<name>/profile.json`, during the
transition also `~/.claude/profiles/<name>/`; field `qmd`: `collections`, `covers`,
`fallback_grep`; contract — `${CLAUDE_PLUGIN_ROOT}/profiles/README.md`). Where a collection takes its
files from is in `index.yml`. One call prints both tables:

```bash
for d in "${HARNESS_HOME:-$HOME/.claude/worfy-harness}/projects" "$HOME/.claude/profiles"; do
  find "$d" -mindepth 2 -maxdepth 2 -name profile.json 2>/dev/null | sort
done | while read -r f; do
  jq -r '"\(.name): \((.qmd.collections // []) | join(", ")) — \(.qmd.covers // "no qmd field")"' "$f" | tr -d '\r'
done
awk 'BEGIN { while ((getline l) > 0) {
  if (l ~ /^collections:/) { c = 1; continue }
  if (c && l ~ /^[^ ]/) c = 0
  split(l, f)
  if (c && l ~ /^  [^ ]/) { n = f[1]; sub(/:$/, "", n) }
  if (c && l ~ /^    path:/) print n "\t" f[2]
} }' ~/.config/qmd/index.yml
```

A profile's collections are a hint about where to expect the answer, not a filter: search the whole
index and do not pass them in the `collections` parameter as an exclusive list. Quirks of a specific
project's paths and copies (for example, that a collection is built from a copy of the main branch)
are in the `rules.md` of its profile: `"${CLAUDE_PLUGIN_ROOT}/bin/profile" --rules`.

The index is refreshed in the background at the start of every session (wrapper
`${CLAUDE_PLUGIN_ROOT}/bin/qmd-mcp`, log `~/.cache/qmd/refresh.log`) and after a turn when the main
branch has moved (Stop hook `qmd-refresh --quiet`); before that, a collection with `update:` in
`index.yml` pulls its own copy (`node "${CLAUDE_PLUGIN_ROOT}/bin/qmd-sync-main" <profile>`), and new files
are embedded. The index is a snapshot taken at session start: read uncommitted changes and work
branches from the working tree.

## Where qmd comes from

qmd is part of the Harness, and the Harness works without it: its search then goes through `grep`.
You do not install it, download models or add collections on your own: each of these steps needs
the user's consent or writes outside the project. Two ways install it after the user agrees: worfy
on its first-run screen, and, without the app, `node "${CLAUDE_PLUGIN_ROOT}/bin/qmd-install"`. Run
with no option, that script only prints what it would install and download, with the size, and the
three answers: `--yes [<profile>...]` (qmd, its models and the collections of those profiles),
`--yes --no-models [<profile>...]` (qmd without the models: search by words only) and `--no`
(nothing installed; the search goes through `grep`). Pass the user's answer, never your own.

- **The server.** The plugin declares it in `${CLAUDE_PLUGIN_ROOT}/.mcp.json` as `qmd`; its tools
  are `mcp__plugin_worfy_qmd__query`, `__get`, `__multi_get`, `__status`. Sessions that worfy starts
  register the same command themselves as `plugin_worfy_qmd`, with the same tool names.
- **The program.** `qmd` 2.8.3 (the version is pinned; the scripts rely on its behaviour), installed
  with `npm install -g @tobilu/qmd@2.8.3` after the user agrees, by worfy or by `qmd-install`. It needs node 22.14 or newer (23.6 or newer on the 23 line):
  below that node dies loading qmd's database module, without a word, so the qmd scripts check the
  version first and say so in one line.
- **The models** (about 2.4 GB) are downloaded only after the user agrees, by `qmd pull` with the
  models of `qmd-mcp`; the Russian query expansion model replaces the default one when some project
  has `language.docs: ru`. The answer is the file `~/.claude/worfy-harness/qmd-models`: the first
  line `downloaded` or `skipped`, then the downloaded models. Without `downloaded` `qmd-mcp` exits
  with one line in stderr and the server does not start (otherwise qmd would download the models
  itself on the first query), and `qmd-refresh` runs `qmd update` but not `qmd embed`. Plain word
  search (`qmd search`, BM25) needs no models.
- **The collections** of a project are added by `${CLAUDE_PLUGIN_ROOT}/bin/qmd-collections <profile>`
  (worfy runs it when a project is connected and on its first-run screen, `qmd-install --yes <profile>`
  after it installs qmd): `<profile>-docs` (ADRs,
  CONTEXT, HANDOFF and lessons from the profile's `docs.*` and `lessons`), `<profile>-tickets`
  (`.scratch/`) and `<profile>-memory` (Claude's memory of the project). In Full mode they are read
  from a git copy of the main branch (`~/.cache/qmd/<profile>-<branch>`), in Silent mode from the
  Workflow folder. The script writes the names into `qmd.collections` and a description into
  `qmd.covers` of the profile, never into the project's repository; a second run changes nothing.
- **No server in the session** (no `mcp__plugin_worfy_qmd__*` tools, or `status` fails): search with
  `grep` over the profile's `qmd.fallback_grep` and say in the report that qmd was not available.
  `qmd-mcp` names the reason in one line of stderr, which reaches the server's MCP log of Claude Code
  (whether `/mcp` shows it is not checked yet): no consent to the models or a node qmd dies on (exit code 3),
  no qmd (exit code 127).

## On Windows

Measured on a Windows PC with node 24.21.0 and the Harness models on real project folders: `update`, `embed`, `search`,
`vsearch`, hybrid `query` and `qmd mcp` work. GPU use was not measured, nor a hybrid `query` through `qmd-mcp`. The same rules
hold, with these differences:

- **Folders.** The home folder is `HOME`, then `USERPROFILE`: `%USERPROFILE%\.config\qmd\index.yml` and
  `%USERPROFILE%\.cache\qmd`, models in `models` there. The paths in `index.yml` are quoted, with
  backslashes.
- **Starting.** The server and the scripts run as `node <script>`, never by their first line. npm leaves
  `qmd.cmd`; the scripts run the JavaScript file it names with their own node.
- **`update:` lines.** qmd runs a line as `bash -c <line>`, without a shell of its own, so `bash` must be
  Git Bash. The scripts put Git Bash first on the PATH of `qmd update`. A `qmd update` typed in PowerShell
  may reach the WSL `bash.exe` of System32, or no bash at all: run
  `node "${CLAUDE_PLUGIN_ROOT}/bin/qmd-refresh" --force --wait` instead.

## Server tools

- `query` — hybrid search (BM25 + vector + rerank). Pass `searches`
  (typed sub-queries, up to 10), not a `query` string: the parameters are mutually exclusive,
  and auto-expansion on Russian text (checked 2026-09-06) is weaker than sub-queries written for the question.
  Text answer: `#docid score path - title` per result. `structuredContent`
  additionally has `line` (the line of the best fragment) and `snippet`; if you do not see them,
  fetch the fragment with `get` by `#docid`.
- `get` — a document or a fragment: `file` = the path from the results as is, or `#docid`;
  `fromLine`, `maxLines`. Take 40–80 lines around the hit, not the whole file.
- `multi_get` — several files: parameter `pattern` (glob, comma-separated list or docid);
  large files are skipped; do not read `HANDOFF.md` through it.
- `status` — collections, document counts, documents waiting to be embedded.
- Extra `query` parameters: `limit` (5–8 is enough), `collections: ["memory", "lessons"]`
  (an array; the singular `collection` is silently ignored), `intent` (context for
  disambiguation, does not search by itself), `minScore`, `rerank: false` (faster, but worse ordering).

## How to write `searches`

Write the queries in the language of the documents (the profile's `language.docs`). One call, 3–5 sub-queries,
the first one weighs double:

1. `vec` — the question in your own words, whole:
   "why we dropped websockets and live page updates".
2. `lex` — 2–4 word stems without endings: `deploy watch docs`. In a language with word endings,
   such as Russian, cut the endings off the same way. Matching is
   by prefix, no asterisk needed. Do not write a sentence: terms are combined with AND,
   one extra word zeroes the results. There is `"exact phrase"` (no prefix matching) and `-word`
   for exclusion (only next to a positive term). English identifiers
   (`staleTime`, `legal_lock`) go in a separate lex line; hyphenated ones (`verify-deploy`)
   are searched as an exact phrase, without prefix matching.
3. `hyde` — one or two sentences that look like the expected answer: "We dropped WebSockets
   because the api has no domain; if live updates are needed — SSE from the lot page".
4. A second `lex` with synonyms, when the topic has two names (smoke / smoke checks / verify-deploy).

Example call:

```json
{"searches": [
  {"type": "vec",  "query": "why the deploy watch waits forever after a docs-only merge"},
  {"type": "lex",  "query": "deploy watch docs"},
  {"type": "hyde", "query": "The deploy watch waits for a commit, not for the last run: a docs-only merge moves the last run, and the wait never ends"}
], "limit": 6}
```

## What to keep in mind

- Where a project keeps its lessons is the profile's `lessons` field: `repo:<path>` — in the repository (for example
  `docs/lessons/<topic>.md`; the state file then holds only the current state), `profile` — in
  `~/.claude/worfy-harness/projects/<name>/lessons/` (in the index only if the user set up a collection for it).
- A hit in `memory/MEMORY.md` is the table of contents of the memory files: open the memory file itself.
- A new hybrid query costs 7–14 s, a repeat is instant. Do not run it one word at a time;
  put together one good call.
- The same from a terminal: `qmd query $'vec: …\nlex: …'`, `qmd get <path>` — from a directory without its own `.qmd/`.
