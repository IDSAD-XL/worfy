# 06: guard без лишних отказов — exit code, worktree, glob; отказ опроса CI implementer-у

Type: task
Status: claimed 2026-11-29T10:26Z
PR: #2414
Branch: worfy-dev-speed/06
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
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (exit 1 on the hooks of origin/main) · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 after the neutral sample paths · mac - · 50ccdf701772dff5e491bbc7a1040646ba35267e
- [ ] Fixture ≥ 100 команд из выборки: повторный отказ ≤ 15 %, каждый — настоящая проверка в pipe — число в «Итог»,
      test exit 0; `node scripts/check-personal.mjs` по fixture — exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused; `node scripts/check-personal.mjs` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused; `node scripts/check-personal.mjs` exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` exit 0 · mac - · 50ccdf701772dff5e491bbc7a1040646ba35267e
- [ ] `EnterWorktree` от Subagent-а в worktree и в корне репозитория — отказ со следующим шагом; главная Session
      проходит — test exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
- [ ] Цикл над `gh pr checks` и `gh run watch` от `worfy:implementer` — отказ `ci-poll-implementer`; одиночный
      `gh pr view --json mergeStateStatus` и те же команды главной Session — пропуск — test exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
- [ ] `common.md` даёт шаблоны п. 2, блок isolation п. 3 и строку о glob п. 6; `rules-hooks.test.sh` и test размера
      start context (worfy-throughput 32) — exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
- [ ] Mutation testing reviewer-а: снятие каждого нового правила пропуска и каждого нового отказа краснит test.
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
- [ ] Отказы guard на 1000 tool-вызовов Subagent-ов после merge — Ticket 10 (цель ≤ 5, база 26).

## Итог

Сделано в PR этой ветки.

- **Раздел 2 guard-а** (`harness/hooks/guard.mjs`, `pipeLoss`) судит каждую простую команду: lexer `lex` теперь отдаёт и
  `end` — смещение оператора, который закрыл команду. Отказ — проверке (`VERIFY`, после присваиваний и обёрток), которая
  сама стоит перед `|`/`|&`, без `pipefail` раньше в строке. Группа в pipe целиком (`( … ) |`, `{ …; } |`, `done |`,
  `fi |`) считает piped все проверки до неё, кроме проверки с выводом в файл и `$?` в следующей команде после `;`.
  `$( … )`, обратные кавычки, скрипт `sh -c` и слова `eval` судятся как отдельные строки (`pipefail` доходит до
  подстановки, не до нового shell). Команды чтения — по списку ticket-а; `find -exec`, `rg --pre`, `git grep -O` и `sed`
  без `-n` не в пропуске. Сбой разбора — старое правило «до первого `|`». Известные пределы — в шапке раздела.
- **Текст отказа и `common.md`** дают две формы: `set -o pipefail; <check> 2>&1 | tail -n 40; echo "EXIT=$?"` и
  `<check> > <file> 2>&1; echo "EXIT=$?"; tail -n 40 <file>`; обе — case-ы test-а. В `common.md` — строка про git в
  isolation и строка про glob в кавычках.
- **Раздел 7, `EnterWorktree`**: matcher PreToolUse в `hooks.json` дополнен `EnterWorktree`; Subagent в дереве под
  `.claude/worktrees/` — «You were launched in your own worktree <path> (isolation "worktree"); work there», в корне
  main checkout — «A subagent at the repository root cannot enter a worktree; report it — …». Id `enter-worktree`.
- **Раздел 8, опрос CI**: `worfy:implementer` (по `agent_id`) и `worfy-implementer` (Codex) — отказ на `gh run watch`,
  `gh pr checks --watch`, `watch … gh …` и цикл `while`/`until`/`for`/`repeat` с `gh pr checks`, `gh run view` или
  `gh pr view` в условии или теле. Id `ci-poll-implementer`. `--watch` и `watch` — сверх ticket-а: тот же опрос одной
  командой.
- **Failing test first**: `HOOKS_DIR=<копия hooks origin/main> bash harness/hooks/tests/guard-pipe.test.sh` — exit 1
  (131 FAIL, 64 ok); на ветке — exit 0 (103 ok).
- **Fixture** `harness/hooks/tests/guard-pipe-sample.jsonl`: выгрузка Orchestrator-а — 3502 уникальные команды, которым
  guard отказал «pipe eats the exit code» (транскрипты 2026-11, пути заменены). Правило выборки — каждая 35-я строка
  (35, 70, …, 3500): 100 команд; пути репозитория — `<repo>`, временные — `<tmp>`, приложение — `<app>`; пути файлов этого репозитория
  (`scripts/…`, `src/main/…`, `.github/workflows/…`) переписаны в `tools/…`, `src/app/…`, `ci/…` — Harness нейтрален
  (`plugin-neutral.test.sh`), а решение guard-а от них не зависит. Разметка вручную:
  94 — пропуск, 6 — отказ. Новый guard отказывает **6 из 100 (6 %)**, и каждая — настоящая проверка в pipe без
  `pipefail` (`gh pr checks … | head` ×2, `gh pr checks … | awk`, `pnpm typecheck | grep`, `vitest … | head`,
  `vitest … | tail` в subshell с `PIPESTATUS` снаружи). Guard `origin/main` на той же выборке отказывает 98 из 100.
  Privacy check (`lib/privacy.cjs` `findings`, форма `evidence-check`) — findings=0; grep `/Users/`, `sk-ant-`, имена
  других проектов — 0; `node scripts/check-personal.mjs` — exit 0.
- **Размер `common.md`**: 6 740 знаков (на `main` 6 691), с длинным корнем plugin-а 6 908 (на `main` 6 859); предел куска
  `additionalContext` — 10 000. Стартовый контекст implementer-а (`bin/start-context`) — 14 998 из 15 000 token-ов (на
  `main` 14 981): чтобы не поднимать порог, сокращены формулировки в других разделах `common.md` (список терминов и
  пример метафор в «Plain language», сигналы gate, хвост правила о `file:line`). Запас — 2 token-а: следующий ticket с
  текстом для implementer-а упрётся в порог.
- **Mutation testing** (копия hooks в своём worktree, `HOOKS_DIR`): 56 mutant-ов, все красные в `guard-pipe.test.sh` (M57 — в
  `guard-verification.test.sh`). Первый прогон оставил 6 живых; пять закрыты новыми case-ами, а M29 (`&&` вместо `;`)
  показал лишнее условие — оно снято. Список: M01 каждая проверка считается piped (нет деления на простые команды); M02 `|` в кавычках — pipe; M03 нет пропуска команд чтения; M04 `grep` не команда чтения; M05 `rg --pre` в пропуске; M06 `rg` не команда чтения; M07 `sed` всегда чтение; M08 `sed -n` не чтение; M09 `find -exec` в пропуске; M10 `find` не чтение; M11 `git grep` не чтение; M12 `git grep -O` в пропуске; M13 опция `git -C` не пропускается; M14 `pipefail` не распознаётся; M15 `set +o pipefail` считается pipefail; M16 нет `setopt`; M17 `pipefail` строки доходит до нового shell; M18 `-o pipefail` самого shell не видно; M19 `pipefail` после pipe считается; M20 нет вложенных скриптов; M21 нет `$( )`; M22 нет обратных кавычек; M23 нет `sh -c`; M24 нет `eval`; M25 нет правила группы; M26 `}`/`done`/`fi` не закрывают группу; M27 `)` не закрывает группу; M28 группа: файл не нужен; M30 группа: `$?` не нужен; M31 группа: пропуска нет; M32 сбой разбора пропускает всё; M33 сбой разбора без исключения текстовых утилит; M34 обёртки (`timeout`, `xargs`) не снимаются; M35 `|&` не pipe; M36 вывод в файл — и `2>`; M37 `EnterWorktree`: нет ветки дерева; M38 `EnterWorktree`: нет ветки корня; M39 `EnterWorktree`: отказ и главной Session; M40 `EnterWorktree`: файл `.git` дерева — как корень; M41 опрос CI: отказ любому; M42 опрос CI: отказ и reviewer-у; M43 опрос CI: нет имени Codex; M44 опрос CI: нет `gh run watch`; M45 опрос CI: нет `--watch`; M46 опрос CI: отказ одиночному `gh pr checks`; M47 опрос CI: нет `watch`; M48 опрос CI: нет правила цикла; M49 опрос CI: любой вызов `gh` — опрос; M50 опрос CI: цикл не закрывается; M51 опрос CI: незакрытый цикл не считается; M52 опрос CI: кавычки не маскируются; M53 опрос CI: нет вложенных скриптов; M54 опрос CI: подстановка выходит из цикла; M55 опрос CI: ключевое слово в любой позиции; M56 опрос CI: первая команда цикла вне его; M57 matcher без `EnterWorktree` (краснит `guard-verification.test.sh`).
- Не менял: ADR-0115 и `harness/README.md` называют старый matcher PreToolUse — вне следа ticket-а.
