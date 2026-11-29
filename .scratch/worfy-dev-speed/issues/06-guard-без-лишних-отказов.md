# 06: guard без лишних отказов — exit code, worktree, glob; отказ опроса CI implementer-у

Type: task
Status: open
Blocked by: 02 — плюс вне Epic-а worfy-harness-guarantees 05 (PR #2398 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 2 (отказ опроса CI) и 3; «Откуда», «Трение
инструментов»; «Ticket-ы», 06; «Риски» («guard пропускает больше», «Число из выборки»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: guard); reviewer делает mutation testing: снимает
каждое новое правило пропуска в отдельной копии, хотя бы один test краснеет. Платформенный PR (hook Harness): Windows
verdict до merge. Общий файл `harness/hooks/guard.mjs` с worfy-harness-guarantees 05: тот Ticket, что начат вторым,
ждёт merge первого.

## Что сделать

Отказ «The pipe eats the exit code» — 3861 раз за месяц, 56 % ошибок tool у Subagent-ов. В выборке 665 отказов только
70 (11 %) теряли exit code; 426 сохранили его до первого `|`, 73 имели `|` только в кавычках, 79 — слово проверки в
аргументе команды чтения. Раздел 2 guard-а (`guard.mjs:283-305`) берёт всё до первого `|` строки целиком и ищет там
`pnpm test`, `vitest`, `eslint` и `gh pr checks`.

1. **Раздел 2 судит простые команды.** Строка делится на простые команды по `;`, `&&`, `||` и переводу строки вне
   кавычек и heredoc (лексер `lex` уже есть, `guard.mjs:507`). Отказ — только когда сама простая команда — проверка
   (`VERIFY`) и у неё есть `|` вне кавычек, а `pipefail` не объявлен раньше в строке. Пропуск:
   - вывод проверки ушёл в файл (`> f`, `>> f`, `&> f`, `2>&1 > f`), и `$?` прочитан до следующего pipe
     (`echo "EXIT=$?"`, `rc=$?`, `${pipestatus[1]}`);
   - `|` только внутри кавычек (`pgrep -fl "vitest|pnpm test"`, `--jq '…|…'`);
   - слово проверки — аргумент команды чтения (`grep`, `rg`, `git grep`, `sed -n`, `cat`, `ls`, `ps`, `pgrep`, `find`,
     `head`, `tail`).
   Отказ остаётся для `pnpm test | tail`, `vitest run x | grep`, `gh pr checks 1 | grep` без `pipefail`.
2. **Один шаблон.** Текст отказа и `harness/hooks/rules/common.md`, раздел «Evidence before "green"», дают две готовые
   формы: `set -o pipefail; <check> 2>&1 | tail -n 40; echo "EXIT=$?"` и `<check> > <file> 2>&1; echo "EXIT=$?"; tail -n
   40 <file>`. Обе guard принимает (case-ы test-а).
3. **Команды для агента в isolation** (574 отказа самого Claude Code: «names git in a form too complex to verify», «too
   complex to verify that it stays inside the worktree»): короткий блок в `common.md` — в worktree-isolation одна
   команда git на вызов, буквальные пути, без `$(…)`, циклов и `xargs` вокруг git; чтение `main` — `git show
   origin/main:<path>` из своего дерева, не `cd` в общий checkout.
4. **`EnterWorktree`.** Matcher PreToolUse в `harness/hooks/hooks.json` дополняется `EnterWorktree`. Subagent, чей cwd —
   уже worktree `.claude/worktrees/…` или корень репозитория, получает отказ со следующим шагом: «You were launched in
   your own worktree <path> (isolation "worktree"); work there» или «A subagent at the repository root cannot enter a
   worktree; report it — the orchestrator launches you with isolation "worktree"». Главная Session проходит. Ticket 02
   убрал сам совет вызывать `EnterWorktree`; этот отказ ловит остаток.
5. **Опрос CI implementer-ом** (решение 2): `worfy:implementer` / `worfy-implementer` (по `agent_id`, как раздел 4,
   worfy-harness-guarantees 03) — отказ на `gh run watch` и на цикл `until`/`while`/`for`, в теле которого `gh pr
   checks`, `gh run view` или `gh pr view`: «The orchestrator waits for CI (skill epic-wave). Finish at the open PR and
   report». Одиночный `gh pr view --json mergeStateStatus` проходит. Главная Session и reviewer не отказываются.
6. **Glob в zsh** (117 ошибок «no matches found: --include=*.ts»): строка в `common.md` — glob в аргументе в кавычках
   (`--include='*.ts'`). guard это не проверяет: zsh отвечает сам и сразу.
7. Каждое новое правило — свой id в `deny(reason, rule)` и в строке `WORFY_GUARD_LOG` (`enter-worktree`,
   `ci-poll-implementer`); 09 считает отказы по id.
8. Fixture: не меньше 100 команд из выборки отказов (пути заменены на `<repo>`, без имён пользователя и host-ов,
   `node scripts/check-personal.mjs` зелёный) — в каталоге test-ов guard-а; guard повторно отказывает не больше 15 %
   из них, и каждая такая — настоящая проверка в pipe без `pipefail`.

## Где в коде

- `harness/hooks/guard.mjs` (раздел 2 `:283-305`, `lex` `:507`, `deny` `:106`, шапка — формат `WORFY_GUARD_LOG`)
- `harness/hooks/hooks.json` (matcher PreToolUse)
- `harness/hooks/rules/common.md` (раздел «Evidence before "green"»; предел куска `additionalContext` — 10 000 знаков,
  `LIMIT` в `harness/hooks/inject-rules.mjs:47`)
- `harness/hooks/tests/` — новый `guard-pipe.test.sh` и fixture; `guard-verification.test.sh` (тот же разбор Subagent-а)
- `harness/hooks/tests/rules-hooks.test.sh` (закрепляет matcher)
- feature page `docs/features/skills-agents-and-hooks.md` (раздел guard)

## Готово, когда

- [ ] `guard-pipe.test.sh`: сохранённый exit code, `|` в кавычках, слово проверки в команде чтения, обе формы шаблона —
      пропуск; `pnpm test | tail`, `vitest run x | grep`, `gh pr checks 1 | grep` без `pipefail` — отказ — красный на
      старом guard-е, `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 после.
- [ ] Fixture ≥ 100 команд из выборки: повторный отказ ≤ 15 %, каждый — настоящая проверка в pipe — число в «Итог»,
      test exit 0; `node scripts/check-personal.mjs` по fixture — exit 0.
- [ ] `EnterWorktree` от Subagent-а в worktree и в корне репозитория — отказ со следующим шагом; главная Session
      проходит — test exit 0.
- [ ] Цикл над `gh pr checks` и `gh run watch` от `worfy:implementer` — отказ `ci-poll-implementer`; одиночный
      `gh pr view --json mergeStateStatus` и те же команды главной Session — пропуск — test exit 0.
- [ ] `common.md` даёт шаблоны п. 2, блок isolation п. 3 и строку о glob п. 6; `rules-hooks.test.sh` и test размера
      start context (worfy-throughput 32) — exit 0.
- [ ] Mutation testing reviewer-а: снятие каждого нового правила пропуска и каждого нового отказа краснит test.
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
- [ ] Отказы guard на 1000 tool-вызовов Subagent-ов после merge — Ticket 10 (цель ≤ 5, база 26).

## Итог
