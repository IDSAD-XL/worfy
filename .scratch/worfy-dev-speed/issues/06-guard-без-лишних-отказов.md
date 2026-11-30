# 06: guard без лишних отказов — exit code, worktree, glob; отказ опроса CI implementer-у

Type: task
Status: done 2026-11-30T06:31Z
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
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (179 ok) after review round 1; round-2 cases exit 1 on the round-1 guard · mac - · 8dd1d9d210dbebe40af129e6585f36e7e40f29fe
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (205 ok) after review round 2; round-3 cases exit 1 (21 FAIL) on the round-2 guard · mac - · a9c48075aea61f9124fb1f80b87346a6be668bb5
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (222 ok) after review round 3; round-4 cases exit 1 (10 FAIL) on the round-3 guard · mac - · 93bace3bbf369113c2664398670c66a754dc30af
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (241 ok, property against main over 241 commands) after review round 4; round-5 cases exit 1 (32 FAIL) on the round-4 guard · mac - · 1b2496cb13f27815fe6dd19e77893fa43d0158fd
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (253 ok, property against main over 163 corpus commands, reason fits its line) after review round 5; round-6 cases exit 1 (26 FAIL) on the round-5 guard · mac - · 73d40adf62c66684cee39ce14410a5edf2cda255
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (282 ok, property against main over 173 corpus commands) after max review; round-7 cases exit 1 (28 FAIL) on the round-6 guard; stage code read only in the spelling of the call shell · mac - · 37d52cdf45a9fc7d7701130d5b9f94d2daa4574e
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (312 ok, property against main over 179 corpus commands) after review round 7; round-8 cases exit 1 (24 FAIL) on the round-7 guard; no pipestatus spelling trusted in a new shell script · mac - · 9338bee9d24fac9b5d4f887f6d9d016a07eb3565
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (321 ok) after review round 8; round-9 cases exit 1 (4 FAIL) on the round-8 guard; CLAUDE_CODE_SHELL bare name on PATH, eval in the call shell · mac - · ed964a993e954d99b006e18b5d8bee7b27ca3cbc
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 (337 ok, corpus 186) after the second max review; round-10 cases exit 1 (11 FAIL) on the round-9 guard; zsh time, masked code reads, ci-poll before the pipe rule · mac - · 9e5cd6d14394210526e8e8c2fb6c75af82f2d5f4
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] Fixture ≥ 100 команд из выборки: повторный отказ ≤ 15 %, каждый — настоящая проверка в pipe — число в «Итог»,
      test exit 0; `node scripts/check-personal.mjs` по fixture — exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused; `node scripts/check-personal.mjs` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused; `node scripts/check-personal.mjs` exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` exit 0 · mac - · 50ccdf701772dff5e491bbc7a1040646ba35267e
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused, masked tmp paths and epic names; `node scripts/check-personal.mjs` exit 0 · mac - · 8dd1d9d210dbebe40af129e6585f36e7e40f29fe
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused; `node scripts/check-personal.mjs` exit 0 with guard-pipe-corpus.jsonl · mac - · 1b2496cb13f27815fe6dd19e77893fa43d0158fd
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused, labels fixed; `node scripts/check-personal.mjs` exit 0 · mac - · 73d40adf62c66684cee39ce14410a5edf2cda255
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0, sample 6 of 100 refused, line 61 label fixed; `node scripts/check-personal.mjs` exit 0 · mac - · 37d52cdf45a9fc7d7701130d5b9f94d2daa4574e
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] `EnterWorktree` от Subagent-а в worktree и в корне репозитория — отказ со следующим шагом; главная Session
      проходит — test exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] Цикл над `gh pr checks` и `gh run watch` от `worfy:implementer` — отказ `ci-poll-implementer`; одиночный
      `gh pr view --json mergeStateStatus` и те же команды главной Session — пропуск — test exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 with -R, --watch=, run list, ! until, loops after then/do/{ and Monitor · mac - · 8dd1d9d210dbebe40af129e6585f36e7e40f29fe
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0: an implementer until-loop over gh pr checks piped into grep is refused as ci-poll-implementer · mac - · 9e5cd6d14394210526e8e8c2fb6c75af82f2d5f4
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] `common.md` даёт шаблоны п. 2, блок isolation п. 3 и строку о glob п. 6; `rules-hooks.test.sh` и test размера
      start context (worfy-throughput 32) — exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 · mac - · 654ec3efad8cfa5f584b6c1930747b35d0c2816a
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 (implementer 14 979 tokens) · mac - · 8dd1d9d210dbebe40af129e6585f36e7e40f29fe
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 (implementer 14 975 tokens) · mac - · a9c48075aea61f9124fb1f80b87346a6be668bb5
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 (implementer 14 983 tokens) · mac - · 93bace3bbf369113c2664398670c66a754dc30af
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 (implementer 14 988 tokens) · mac - · 73d40adf62c66684cee39ce14410a5edf2cda255
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 (implementer 14 988 tokens) · mac - · 37d52cdf45a9fc7d7701130d5b9f94d2daa4574e
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, `bash harness/bin/tests/start-context.test.sh` exit 0 (implementer 14 988 tokens) · mac - · 9338bee9d24fac9b5d4f887f6d9d016a07eb3565
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] Mutation testing reviewer-а: снятие каждого нового правила пропуска и каждого нового отказа краснит test.
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46365301906/job/141673738975 · ci - · 75568371dbbd5b202663980eff877fa9d843f5fe
- [ ] Отказы guard на 1000 tool-вызовов Subagent-ов после merge — Ticket 10 (цель ≤ 5, база 26).
  - evidence: review pass · PR #2414 · - - · 75568371dbbd5b202663980eff877fa9d843f5fe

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
  `additionalContext` — 10 000. Стартовый контекст implementer-а (`bin/start-context`) — 14 998 из 15 000 token-ов в раунде 1 (на
  `main` 14 981; после раунда 5 и rebase — 14 988): чтобы не поднимать порог, сокращены формулировки в других разделах `common.md` (список терминов и
  пример метафор в «Plain language», сигналы gate, хвост правила о `file:line`). Запас — 2 token-а: следующий ticket с
  текстом для implementer-а упрётся в порог.
- **Mutation testing** (копия hooks в своём worktree, `HOOKS_DIR`): 56 mutant-ов, все красные в `guard-pipe.test.sh` (M57 — в
  `guard-verification.test.sh`). Первый прогон оставил 6 живых; пять закрыты новыми case-ами, а M29 (`&&` вместо `;`)
  показал лишнее условие — оно снято. Список: M01 каждая проверка считается piped (нет деления на простые команды); M02 `|` в кавычках — pipe; M03 нет пропуска команд чтения; M04 `grep` не команда чтения; M05 `rg --pre` в пропуске; M06 `rg` не команда чтения; M07 `sed` всегда чтение; M08 `sed -n` не чтение; M09 `find -exec` в пропуске; M10 `find` не чтение; M11 `git grep` не чтение; M12 `git grep -O` в пропуске; M13 опция `git -C` не пропускается; M14 `pipefail` не распознаётся; M15 `set +o pipefail` считается pipefail; M16 нет `setopt`; M17 `pipefail` строки доходит до нового shell; M18 `-o pipefail` самого shell не видно; M19 `pipefail` после pipe считается; M20 нет вложенных скриптов; M21 нет `$( )`; M22 нет обратных кавычек; M23 нет `sh -c`; M24 нет `eval`; M25 нет правила группы; M26 `}`/`done`/`fi` не закрывают группу; M27 `)` не закрывает группу; M28 группа: файл не нужен; M30 группа: `$?` не нужен; M31 группа: пропуска нет; M32 сбой разбора пропускает всё; M33 сбой разбора без исключения текстовых утилит; M34 обёртки (`timeout`, `xargs`) не снимаются; M35 `|&` не pipe; M36 вывод в файл — и `2>`; M37 `EnterWorktree`: нет ветки дерева; M38 `EnterWorktree`: нет ветки корня; M39 `EnterWorktree`: отказ и главной Session; M40 `EnterWorktree`: файл `.git` дерева — как корень; M41 опрос CI: отказ любому; M42 опрос CI: отказ и reviewer-у; M43 опрос CI: нет имени Codex; M44 опрос CI: нет `gh run watch`; M45 опрос CI: нет `--watch`; M46 опрос CI: отказ одиночному `gh pr checks`; M47 опрос CI: нет `watch`; M48 опрос CI: нет правила цикла; M49 опрос CI: любой вызов `gh` — опрос; M50 опрос CI: цикл не закрывается; M51 опрос CI: незакрытый цикл не считается; M52 опрос CI: кавычки не маскируются; M53 опрос CI: нет вложенных скриптов; M54 опрос CI: подстановка выходит из цикла; M55 опрос CI: ключевое слово в любой позиции; M56 опрос CI: первая команда цикла вне его; M57 matcher без `EnterWorktree` (краснит `guard-verification.test.sh`).
- Не менял: ADR-0115 (строка 29) называет старый matcher PreToolUse — ADR вне следа ticket-а, датированную строку
  добавит Orchestrator. `harness/README.md` (строка про Bash guard) исправлен во втором раунде по brief-у.

### Раунд 2 (review r1 PR #2414: REJECTED)

- **Redirect после `)`**: команда из одних redirect-ов (`2>&1` после `)`) больше не отдельная команда — join группы
  тянется через неё. `(cd x && pnpm test) 2>&1 | tail -20`, `(pnpm test)2>&1|tail`, `( pnpm lint; pnpm test ) 2>&1 | tail`
  — отказ.
- **Проверка по слову команды** (`isCheck`): программа и её subcommand, а не слово проверки где-то в аргументах.
  Проверка — `vitest`/`eslint`/`tsc`/`jest`/`pytest`; `pnpm`/`yarn`/`npm`/`bun` со script-ом `lint`/`test`/`typecheck`/
  `check`/`build` или таким tool-ом; `npx` и подобные; `node`/`electron` со script-ом такого tool-а, gate (`gate.mjs`) или
  `--test`; shell с `*.test.sh` или `gate.sh` и такой файл сам по себе; скрипт `sh -c` и слова `eval` с проверкой, чей
  вывод не в файл (`bash -c "pnpm test" | tail` раньше проходил — дыра найдена при mutation testing, закрыта); `gh pr checks`;
  обёртки (`env`, `timeout`, `xargs`, `sudo`, `watch`), `find -exec`, `rg --pre`, `git grep -O`, `e` у `sed`. Пропуск:
  `echo`, `printf`, `awk`, `wc`, `sort | uniq`, `diff`, `jq`, `git diff -- vitest.config.ts`, `git show HEAD:vitest.config.ts`,
  `git log --grep="pnpm test"`, `gh issue list --search …`. Все deny-case-ы раунда 1 — по-прежнему отказ.
- **`pipefail` по вложенности**: уровень (subshell, группа, `if`, цикл, тело функции) наследует `pipefail` сверху и
  теряет свой при выходе; `set +o pipefail`, `unsetopt pipefail`, `setopt nopipefail` выключают. Первая стадия, чей код
  читает следующая команда после `;` или перевода строки (`${pipestatus[1]}`, `${PIPESTATUS[0]}`), — пропуск.
- **VERIFY** (правило сбоя разбора) дополнен gate (`gate.mjs`/`gate.sh`), `*.test.sh` и `node --test`. Heredoc в shell
  (`bash <<EOF`) — известный предел в шапке раздела. Case-ы: `esac |`, `timeout 3000 gh run watch 12`, `yarn test | tail`,
  `pnpm build | tail`.
- **Опрос CI**: `! until …` и цикл после `then`/`do`/`{` — отказ (начало цикла — начало команды, а не ключевое слово);
  `-R`/`--repo` и другие флаги `gh` до subcommand пропускаются; `--watch=…`; `gh run list` в POLLS и в `watch gh`. Текст
  отказа и комментарий больше не предлагают `gh pr checks`: одиночный взгляд — только `gh pr view --json mergeStateStatus`;
  страница `docs/features/skills-agents-and-hooks.md` — так же.
- **Monitor**: доходит ли он до PreToolUse с `tool_input.command`? Да: установленный guard Stable (matcher
  `Bash|apply_patch`, раздел 2 только для `tool_name` Bash) отказал моему вызову Monitor «The pipe eats the exit code» —
  hook Monitor-а приходит через matcher Bash как `tool_name` Bash. На случай отдельного `tool_name` Monitor добавлен в
  matcher `hooks.json` и считается shell-командой во всех разделах (pin-ы matcher-а в `rules-hooks.test.sh` и
  `guard-verification.test.sh` обновлены). Живой вызов с `tool_name` Monitor не проверен.
- **Fixture**: пути `/tmp/…` — `<tmp>`, имена Epic-ов — `<epic>`; grep `worfy` и `/tmp/` по fixture — 0. Новый guard
  отказывает 6 из 100 (6 %), разметка та же.
- **Failing test first**: case-ы раунда 2 на guard-е раунда 1 (копия `git archive` head 2fa117d43, `HOOKS_DIR`) — exit 1,
  36 FAIL из 165; case-ы `sh -c`/`eval` и `${pipestatus[1]}` после subshell — exit 1, 5 FAIL на guard-е до этой правки.
  После — exit 0, 179 ok.
- **Mutation testing раунда 2** (копия hooks в `node_modules/.cache` своего worktree, `HOOKS_DIR`): 46 mutant-ов, все
  красные (H01 — в `guard-verification.test.sh`, остальные — в `guard-pipe.test.sh`). Первый прогон оставил 6 живых (C10,
  R05, R07, R25, R26, V01) — закрыты новыми case-ами. Список: R01 команда из redirect-ов — отдельная; R02 `sudo` не
  обёртка; R03 `sudo`/`watch` не снимаются; R04 нет слова после значения опции; R05 то же без условия опции; R06 `*.test.sh`
  сам по себе не проверка; R07 `gate.sh` сам по себе; R08 script-ы `pnpm` не проверки; R09 `pnpm exec <tool>`; R10 `npx`;
  R11 `node --test`; R12 `node -p` не останавливает поиск; R13 regex script-а `node`; R14 `gate.mjs`; R15 shell с
  `*.test.sh`; R16 shell с `gate.sh`; R17 `sh -c` не проверка; R18 `sh -c` без учёта вывода в файл; R19 `eval`; R20
  `gh pr checks`; R21 `find -exec`; R22 `rg --pre`; R23 `git grep -O`; R24 `sed e`; R25 `>|` — pipe; R26 уровень не
  теряет `pipefail`; R27 уровень не наследует; R28 `set +o` включает; R29 `unsetopt`; R30 `setopt nopipefail`; R31
  `pipestatus` второй стадии; R32 `pipestatus` после `&&`; R33 `pipestatus` любой стадии; R34 без `pipestatus`; C01 цикл
  с ключевого слова; C02 ключевое слово после `then`/`do`/`{` не видно; C03 `-R` не пропускается; C04 subcommand без
  `ghWords`; C05 `--watch=`; C06 `run list`; C07 `timeout` перед `gh`; C08 Monitor не shell; C09 текст снова предлагает
  `gh pr checks`; C10 `watch gh run list`; V01 VERIFY без gate; H01 matcher без Monitor.
- **Стартовый контекст implementer-а** — 14 979 из 15 000 token-ов (`main` 14 981), `common.md` — 6 729 B (`main`
  6 733): формулировка isolation — «git that Claude Code cannot prove», сокращены «Unbounded output» и список Scope. Запас
  21 token (~56 B) — #2413 (+45 B) помещается.
- **Почему не `pastWrappers`/`substitutionsOf`**: раздел 2 выполняется на верхнем уровне до инициализации этих `const`
  (TDZ), поэтому helper-ы — свои function declaration. `rules-hooks.test.sh` не читает `HOOKS_DIR` — не менял.
- **Известные пределы** (шапка раздела 2): проверка через переменную (`$CHECK | tail`), файл script-а, heredoc в shell,
  опция обёртки со значением, которую guard не знает (`timeout -s KILL 300 pnpm test`); правило группы считает все
  проверки строки до неё; `)` шаблона `case` закрывает уровень раньше.

### Раунд 3 (review r2 PR #2414: REJECTED)

- **Программы вне списков** (`isCheck`): программа без своего правила и не текстовая утилита (`TEXT_ONLY` main-а и
  `READS_ONLY`: `ls`, `ps`, `pgrep`, `which`, `type`, `man`, `cut`, `tr`, `tee`, `stat`, `du`…) — проверка, если среди её
  слов есть слово проверки (`VERIFY`), как в guard-е до этого ticket-а. Все 14 форм verdict-а — deny case-ы:
  `python -m pytest`, `python3 -m pytest`, `uv run`, `poetry run`, `pipenv run`, `corepack pnpm test`, `cross-env`,
  `dotenv --`, `direnv exec`, `mise exec --`, `op run --`, `nix develop -c`, `docker compose run`, `ssh host`; плюс
  `env CI=1 python -m pytest`. Red first: 15 FAIL до правки.
- **`readsStage`**: `${pipestatus[1]}` в комментарии или в одинарных кавычках не считается чтением кода — отказ.
- **Уровни `pipefail`**: сбрасывают только subshell-ы — `( )`, `$( )`, `<( )`; группа, `if`, цикл и тело функции —
  нет (пример verdict-а с `setopt`/`set -o` в `if` — пропуск). `<( … )` и `>( … )` судятся как подстановка: проверка в
  них не стадия внешнего pipe (`cat <(pnpm test) | tail` — пропуск), pipe внутри — судится. Новый предел: `pipefail` в
  теле функции считается, даже если функция не вызвана.
- **`common.md`**: в строку Scope вернулись «ADRs» и «code comments»; байты сэкономлены в блоке isolation («not by
  `cd`»). 6 717 B; стартовый контекст implementer-а — 14 975 из 15 000 token-ов.
- **Mutation testing раунда 3**: 12 mutant-ов, все красные в `guard-pipe.test.sh`. Первый прогон оставил 3 живых: N08 и
  N12 были несимметричными (открывали уровень без закрытия) — заменены честными, N11 закрыт новым case-ом. Список: N01
  запасное правило выключено; N02 без `TEXT_ONLY`; N03 без `READS_ONLY`; N04 `VERIFY` только по первому аргументу; N05
  одинарные кавычки читают код; N06 комментарий читает код; N07 и двойные кавычки маскируются; N08 группа сбрасывает
  `pipefail`; N09 subshell не сбрасывает; N10 `<( )` не подстановка; N11 `<(` в кавычках переписывается; N12 уровни
  раунда 2 (`if`, циклы, группы).
- Не делал (Consider verdict-а, low): `node --import tsx --test x.ts | tail` проходит — значение опции останавливает
  поиск, как на main.

### Раунд 4 (review r3 PR #2414: REJECTED, один high)

- **Слово проверки и в ветках `node`, shell и `git`** (`isCheck`, helper `named`): ветка, чьё правило проверки не
  нашло, больше не отвечает `false`, а проверяет слово проверки в аргументах (`VERIFY`), как запасное правило. Deny
  case-ы — пять форм verdict-а: `node -e "…execSync('pnpm test')…"`, `node tools/run.mjs vitest run`,
  `deno run -A npm:vitest run`, `bash tools/ci.sh pnpm test`, `git bisect run pnpm test`; плюс `node --eval=…`,
  `git rebase -x "pnpm lint"`, `git submodule foreach pnpm test`. Сверх verdict-а: `node --run test` (script
  `package.json`) — проверка, `node --run dev` — нет.
- **`git`**: подкоманды, которые только читают или записывают (`GIT_DATA`: `log`, `show`, `diff`, `status`, `commit`…),
  — их слова данные; `git grep` без `-O` — данные; любая другая (`bisect`, `rebase`, `submodule`…) — слово проверки.
- **Обёртки**: слово после значения опции судится без запасного правила (`strict`): `xargs -I {} grep -l vitest {}`
  — пропуск, `timeout -s KILL 300 pnpm test` и `env -i pnpm test` — отказ. Предел «опция обёртки со значением» снят
  из шапки.
- **Проход по всем `return false` в `isCheck`**: изменены `node`/`deno` (`-e`/`-p`, script, только опции), shell
  (script без `*.test.sh`), `git` (не `grep`). Оставлены: пустая команда и предел глубины; `gh` кроме `pr checks`,
  `find` без `-exec`, `rg` без `--pre`, `git grep` без `-O`, `sed` без `e` — они не запускают другую команду, а их
  аргументы — данные (поиск, запрос к GitHub); `sh -c` с проверкой, чей вывод в файл, — exit code сохранён.
- **Consider**: комментарий в следующей команде ищется по тексту со всеми кавычками под маской —
  `echo "rc # ${pipestatus[1]}"` читает код. В `common.md` вернулось «to the shared checkout»; стартовый контекст
  implementer-а — 14 983 из 15 000 token-ов. Не делал: `{ set -o pipefail; } | cat; pnpm test | tail` проходит на обоих
  guard-ах (группа в pipe — subshell) — записано в шапке как предел.
- **Failing test first**: case-ы раунда 4 на guard-е раунда 3 — exit 1, 10 FAIL; после — exit 0, 222 ok.
- **Mutation testing раунда 4**: 16 mutant-ов, все красные в `guard-pipe.test.sh`: Q01 `named` всегда `false`; Q02
  `node -e` — `false`; Q03 script `node` без слова проверки; Q04 `node` с одними опциями — `false`; Q05 нет `--run`;
  Q06 значение `--run=` не читается; Q07 shell без слова проверки; Q08 `GIT_DATA` пуст; Q09 прочие подкоманды `git` —
  `false`; Q10 нет `strict`; Q11 нет слова после значения; Q12 только путь значения; Q13 запасное правило без `strict`;
  Q14 комментарий ищется при открытых двойных кавычках; Q15 комментарий не вырезается; Q16 `git grep` без `-O` —
  слово проверки.

### Раунд 5 (review r4 PR #2414: REJECTED, два high и med; смена подхода)

- **Fail-closed** (`isCheck`, `textOnly`): простая команда со словом проверки где угодно, включая слово программы
  (`VERIFY` main-а, дополненный `bun`/`deno` и `node --test`/`--run` в любом месте), — проверка, если она не только
  читает или печатает текст: текстовая утилита (`TEXT_ONLY`, `READS_ONLY` + `fd`, `tree`, `lsof`, `history`, `date`,
  `pwd`, `printenv`) после присваиваний и обёрток (и после значения опции обёртки из явного списка: `xargs -I {}`,
  `env -u NAME`), `git` с подкомандой из `GIT_DATA` (добавлены `show-branch`, `ls-remote`, `cherry`, `diff-tree`,
  `diff-index`, `diff-files`), `gh` кроме `pr checks`. `find -exec`, `rg --pre`, `e` у `sed`, `git grep -O` — не
  текстовые. Ветки по программам (`node`, `deno`, shell, `npx`, `pnpm`, обёртки, `strict`, `scriptChecks`) удалены.
- **Только первая стадия pipeline**, как на main: `cat package.json | node -p "…vitest" | head`,
  `git ls-files | node tools/count.mjs --tool eslint | head`, `echo HEAD | git show-branch vitest-fix | head` — пропуск.
  Цена: `ls t | xargs vitest run | tail` и `cat x | pnpm test | tail` тоже проходят (как на main) — case-ы раундов 1–2
  переписаны на первую стадию.
- **Найденное по ходу**: `vue-tsc`, `pytest-3`, `pnpm exec vue-tsc`, `npx vue-tsc`, `env -i pytest-3`, `node --run vitest`,
  `node --run tsc`, `node --import tsx --test`, `node --test-only`, `deno test`, `deno task test`, `bun test` — отказ.
  `bash -c "pnpm test > o.log; echo $?" | tail` теперь отказ (fail-closed), `node x.mjs --test | tail` — отказ.
- **Свойство против main** (`guard-pipe.test.sh`, `guard-pipe-corpus.jsonl`, 141 команда: все команды из verdict-ов
  r1–r4 с pipe и наборы reviewer-а c1–c5, пути `scripts/` переписаны в `tools/`; плюс выборка 100 строк с полем `main`).
  Verdict guard-а main 9fc8c588c записан данными (`main`), живого вызова main нет. Проверка: решение совпадает с `want`;
  если main отказывает, а guard пропускает, — у строки причина из закрытого списка (`exit code kept`, `pipe in quotes`,
  `text utility`, `check not piped`); если main пропускает, а guard отказывает, — `stricter`. На guard-е раунда 4 —
  16 нарушений.
- **Red first**: case-ы раунда 5 на guard-е раунда 4 — exit 1, 32 FAIL; после — exit 0, 241 ok.
- **Mutation testing раунда 5**: 20 mutant-ов, все красные (`guard-pipe.test.sh`; у 13 краснеет и свойство против
  main). S01 текстовые утилиты тоже проверки; S02 всё только читает; S03 `find -exec` читает; S04 `rg --pre`; S05 `sed e`;
  S06 `git grep -O`; S07 любая подкоманда `git` читает; S08 `gh pr checks` читает; S09 без `READS_ONLY`; S10 без
  `TEXT_ONLY`; S11 без пропуска значения опции; S12 любая опция со значением; S13 судится каждая стадия; S14 слово
  программы не судится; S15 без `bun`/`deno`; S16 без `node --test`/`--run` в любом месте; S17 `sudo` в обёртках (убит
  после отката этой правки: `sudo` уходит в раздел 5); S18 `pytest` в `READS_ONLY` (убит новым case-ом `pytest -q`); S19
  `node` в `READS_ONLY`; S20 `bisect` в `GIT_DATA`.
- Текст правил (`common.md`) не менялся: стартовый контекст implementer-а — 14 983 из 15 000 token-ов.

### Раунд 6 (review r5 PR #2414: REJECTED, high и med)

- **Скрипт в кавычках для удалённого или контейнерного запуска** (`carried`, `pastRunners`): у команды, которая не
  текстовая утилита, слово в кавычках с `|` и пробелом (без учёта `$( )` и обратных кавычек) — скрипт нового shell-а без
  `pipefail`. Так `ssh pc 'cd repo && pnpm test 2>&1 | tail -40'`, `docker compose exec app sh -c '…'`,
  `docker run --rm img sh -c "…"`, `wsl -e bash -c '…'`, `pwsh -c '…'`, `powershell -Command "…"`, `cmd /c "…"`,
  `nix-shell --run '…'` — отказ, как на main. `pastRunners` снимает значения опций обёрток (`env -C w`, `env -u NAME`,
  `xargs -I {}`, `flock`, `script -q`, `timeout -k`, `--`), `-c --` у shell-а тоже пропускается: `env -C w bash -c '…'`,
  `bash -c -- '…'`, `xargs -I {} sh -c 'vitest run {} | tail' < f`, `flock /tmp/l.lock bash -c '…'`,
  `script -q /dev/null bash -c '…'` — отказ. Пропуск: скрипт со своим `pipefail` (`ssh pc 'set -o pipefail; pnpm test | tail'`,
  `bash -o pipefail -c -- '…'`), шаблон `vitest run -t 'a\|b'` (в слове нет пробела) с сохранённым exit code.
  Старый пропуск значения опции в `textOnly` заменён снятием значений в `pastRunners`: `env -u grep pnpm test | tail`
  теперь отказ.
- **Подстановка в стадии pipeline** (`substitutedCheck`): проверка внутри `<( )` или `$( )` первой стадии (и её
  redirect-ов) считается переданной в pipe, если не пишет в файл: `cat <(pnpm test) | tail`, `echo "$(pnpm test)" | tail`,
  `grep FAIL <(vitest run) | head`, `tee out.log < <(pnpm test) | tail` — отказ. `echo "$(git rev-parse HEAD)" | tail` и
  `echo "$(pnpm test > o.log 2>&1; echo $?)" | tail` — пропуск.
- **Мелкое**: `gh -R o/r pr checks 12 | tail` — отказ (`VERIFY` читает флаги между `gh` и `pr checks`). В выборке
  `guard-pipe-sample.jsonl` метки строк 3, 18, 20, 44, 45, 47, 56 исправлены на `pipe in quotes`, строк 82, 91, 99 — на
  `check not piped`. Свойство теперь проверяет, что причина подходит к строке (`FITS`: у каждой причины свой признак в
  тексте команды). Число стартового контекста в строке раунда 1 исправлено на измеренное: 14 988.
- **Корпус**: 163 команды (+13 форм запуска, +4 формы подстановки, `gh -R`, строки пропуска), verdict main 9fc8c588c
  записан данными. `cat <(pnpm test) | tail` и `diff <(pnpm test) <(pnpm lint) | tail` теперь `deny`, как на main.
  Выборка: по-прежнему 6 из 100 отказов.
- **Red first**: case-ы и корпус раунда 6 на guard-е раунда 5 — exit 1, 26 FAIL (19 из них — нарушение свойства против
  main); после — exit 0, 253 ok.
- **Mutation testing раунда 6**: 14 mutant-ов, 13 красные (`guard-pipe.test.sh`; у 9 краснеет и свойство против main).
  T01 нет правила слова-скрипта; T02 без условия пробела; T03 слова текстовых утилит тоже скрипты; T04 скрипт `-c`
  судится дважды; T05 `--` после `-c` не пропускается; T06 слово-скрипт наследует `pipefail`; T07 без `substitutedCheck`;
  T08 без redirect-ов в `substitutedCheck`; T09 без исключения записи в файл; T11 значения опций обёрток не снимаются;
  T12 `gh` без флагов перед `pr checks`; T13 `carried` без redirect-ов; T14 `pipefail` в опциях `-c` не учитывается.
  T10 (`substitutedCheck` судит и скрипты нового shell-а) выжил: эквивалентный mutant — текст такого скрипта — слово
  стадии, которое `isCheck` уже читает. Строка пропуска удалена, вместо неё комментарий.
- **Известные пределы** (в шапке раздела 2 `guard.mjs`): текстовая утилита, которая сама запускает команду, проходит —
  `awk 'BEGIN{system("pnpm test")}'`, `sed '/x/e vitest run'`, `git -c diff.external=…`, `GIT_EXTERNAL_DIFF=vitest git diff`,
  `sort --compress-program=vitest`. По правилу владельца «не перебарщивать с security» они не ловятся. Значение опции
  обёртки с именем текстовой утилиты (`env -u grep pnpm test`) теперь ловится — снятием значений.
- Текст правил (`common.md`) не менялся: стартовый контекст implementer-а — 14 988 из 15 000 token-ов.

### Раунд 7 (max review PR #2414: REJECTED, один high)

- **Код стадии — только в написании shell-а вызова** (`callShell`, `stageCode`, `readsFirstStage`, правило группы): в
  zsh `${PIPESTATUS[0]}` пуст (`zsh -c 'false | cat; echo "Z=[${PIPESTATUS[0]}]"'` печатает `Z=[]`), в bash и Git Bash
  пуст `${pipestatus[1]}`. Shell вызова: на Windows — Git Bash, иначе `CLAUDE_CODE_SHELL`, иначе `SHELL` (по имени
  файла); `CLAUDE_GUARD_SHELL` (только test-ы) задаёт его сам. zsh читает только `${pipestatus[1]}`, bash — только
  `${PIPESTATUS[0]}`; любой другой или неизвестный shell — ни то, ни другое (отказ). Правило группы принимает `$?` и
  написание своего shell-а. Текст отказа называет правильное написание для shell-а вызова. Так
  `pnpm lint 2>&1 | tail -40; echo "EXIT=${PIPESTATUS[0]}"` в zsh — отказ, как на main.
- **Test-ы** идут в zsh (`CLAUDE_GUARD_SHELL=zsh`, как Bash tool на Mac), case-ы bash, Git Bash
  (`C:\Program Files\Git\bin\bash.exe`), `fish` и `sh` задают shell сами; case-ы без override — `SHELL=/bin/bash` и
  `CLAUDE_CODE_SHELL` перед `SHELL` — решаются одинаково на всех платформах. Один case (`SHELL=/bin/zsh` без override)
  по замыслу решается по-разному: на Windows — пропуск (Git Bash), иначе — отказ. Причина «exit code kept» в свойстве
  теперь требует `$?`, `pipefail` или `${pipestatus[1]}`. Метка строки 61 выборки исправлена: `${PIPESTATUS[0]}` в zsh
  пуст.
- **Мелкое**: значения опций — свои у каждой обёртки (`caffeinate` берёт значение только после `-t` и `-w`), так
  `caffeinate -d/-s/-u pnpm test | tail` — отказ; правило pipe не судит команду Monitor (наблюдение, а не запуск
  проверки; отказ опроса CI implementer-у остаётся); `fd -x/-X/--exec/--exec-batch`, `gh codespace ssh` (`gh cs ssh`) и
  `gh extension exec` (`gh ext exec`) — не только чтение; у `readsStage` убран параметр `stage` (всегда 0), функция
  названа `readsFirstStage`; 100 строк выборки идут через guard один раз; комментарий о hoisting исправлен
  (`pastWrappers` поднимается, но читает константу `RUNS_NEXT`, до которой верхний уровень ещё не дошёл).
- **Корпус**: 173 команды (+10: `${PIPESTATUS[0]}` в zsh, группа с ним, `caffeinate`, `fd`, `gh codespace ssh`,
  `gh extension exec`), verdict main 9fc8c588c записан данными. Выборка: по-прежнему 6 из 100 отказов.
- **Red first**: case-ы и корпус раунда 7 на guard-е раунда 6 (ec49e3791) — exit 1, 28 FAIL (8 из них — нарушение
  свойства против main); после — exit 0, 282 ok.
- **Mutation testing раунда 7** (выбор shell-а и мелкое): 17 mutant-ов, 16 красные. U01 оба написания в любом
  shell-е; U02 написания zsh и bash переставлены; U03 неизвестный shell как zsh; U05 без `CLAUDE_CODE_SHELL`; U06 без
  `SHELL`; U07 без `CLAUDE_GUARD_SHELL`; U08 путь shell-а без имени файла; U09 правило группы берёт любое написание;
  U10 правило группы не берёт ни одного; U11 отказ без формы shell-а; U12 Monitor снова под правилом pipe; U13
  `caffeinate -d/-s/-u` со значением; U14 `fd -x` только читает; U15 `gh codespace ssh` и `gh extension exec` только
  читают; U16 общий список значений для всех обёрток; U17 `readsFirstStage` без shell-а. Выжил U04 (Windows не
  принуждается к bash): на Mac его нельзя отличить, его убивает case `SHELL=/bin/zsh` только на Windows CI job.
- Текст правил (`common.md`) не менялся: стартовый контекст implementer-а — 14 988 из 15 000 token-ов.

### Раунд 8 (review r7 PR #2414: REJECTED, один high)

- **Скрипт нового shell-а не верит ни одному написанию** (`pipeLoss(…, nested)`, выбран простой fail-closed путь, а не
  передача shell-а скрипта): скрипт `-c` shell-а и слово-скрипт в кавычках (`bash -c`, `zsh -c`, `sh -c`,
  `timeout 600 bash -c`, `ssh pc '…'`) судятся без `${pipestatus[1]}` и `${PIPESTATUS[0]}` — shell такого скрипта guard
  не знает, и в zsh вызова `bash -c '…${pipestatus[1]}'` раньше проходил, а настоящий bash печатал `EXIT=`. Код там
  держат только `pipefail` (в скрипте или `-o pipefail` у shell-а) и форма с файлом и `$?`. Метка `nested` идёт вниз:
  подстановка внутри такого скрипта тоже без написаний; подстановка в строке вызова судится по shell-у вызова. Отказ для
  такого скрипта говорит именно это, без совета о написании.
- **`CLAUDE_CODE_SHELL`** берётся, только если это исполняемый файл (`runnable`: `X_OK` и обычный файл), иначе —
  `SHELL`, как делает Claude Code.
- **Test-ы**: `bash -c`, `zsh -c`, `sh -c`, `timeout 600 bash -c`, `ssh pc` с каждым написанием под
  `CLAUDE_GUARD_SHELL` zsh и bash (20 case-ов, все — отказ с текстом про новый shell); пропуск — свой `pipefail` и форма
  с файлом; группа и подстановка внутри скрипта; `CLAUDE_CODE_SHELL` несуществующий, без бита исполнения и папка —
  решает `SHELL`. Case «CLAUDE_CODE_SHELL comes before SHELL» теперь берёт `/bin/bash`. Корпус — 179 команд (+6 форм
  из verdict-а, у main и у ветки — отказ). Выборка и свойство не изменились: 6 из 100 отказов.
- **Red first**: новые case-ы на guard-е раунда 7 (c1aa708cf) — exit 1, 24 FAIL; после — exit 0, 312 ok.
- **Mutation testing раунда 8**: 11 mutant-ов, все красные. N01 вложенный скрипт берёт написание вызова; N02 так же в
  правиле группы; N03 метка не идёт вниз; N04 метка не ставится; N05 подстановки тоже вложенные; N06 отказ без текста
  про новый shell; N07 `CLAUDE_CODE_SHELL` без проверки файла; N08 `CLAUDE_CODE_SHELL` не читается; N09 без проверки
  бита исполнения (убит case-ом файла 644); N10 показанная проверка теряет метку; N11 папка за файл.
- Текст правил (`common.md`) не менялся: стартовый контекст implementer-а — 14 988 из 15 000 token-ов.

### Раунд 9 (review r8 PR #2414: REJECTED, один med)

- **`CLAUDE_CODE_SHELL` по правилу Claude Code** (`codeShell`): значение берётся, если в его имени есть `bash` или `zsh`
  и оно запускается — путь к исполняемому обычному файлу или голое имя (без `/`), для которого исполняемый файл
  найден в папке `PATH`. Claude Code проверяет имя через `<имя> --version`; guard shell не запускает, а ищет файл.
  Иначе решает `SHELL`. Раньше `runnable("bash")` проверял путь от cwd, и `CLAUDE_CODE_SHELL=bash` при
  `SHELL=/bin/zsh` давал zsh.
- **`eval`** (low): его слова — скрипт shell-а вызова и уже отданы `carried` как таковой; второе правило (слово с `|` и
  пробелом — скрипт нового shell-а) для `eval` больше не срабатывает. В zsh `eval '…${pipestatus[1]}'` — пропуск,
  `eval '…${PIPESTATUS[0]}'` — отказ; в bash наоборот.
- **Test-ы**: голое имя `bash` в папке `PATH` (скрипт-заглушка 755, guard его не запускает) при `SHELL=/bin/zsh` —
  написание bash; голое имя не на `PATH` и неисполняемое на `PATH` — решает `SHELL`; `CLAUDE_CODE_SHELL=/bin/sh` —
  решает `SHELL`; `eval` с обоими написаниями под zsh и bash. Выборка — по-прежнему 6 из 100 отказов.
- **Red first**: новые case-ы на guard-е раунда 8 (804cfe0bf) — exit 1, 4 FAIL; после — exit 0, 321 ok.
- **Mutation testing раунда 9**: 4 mutant-а, все красные. P01 голое имя не ищется на `PATH`; P02 голое имя берётся без
  поиска; P03 годится любое имя, не только `bash`/`zsh`; P04 слово `eval` снова скрипт нового shell-а.

### Раунд 10 (второй max review PR #2414: REJECTED, один high)

- **`time` в zsh** (`timed`): в zsh `time` сбрасывает `pipestatus` (`zsh -f -c 'f(){ return 7; }; time f | cat; echo
  "EXIT=${pipestatus[1]}"'` печатает `EXIT=0`), bash `PIPESTATUS` после `time` сохраняет. Fail-closed: в zsh чтение
  `${pipestatus[1]}` не засчитывается, если между концом предыдущей команды и концом проверки (вне кавычек) стоит
  слово `time` — `time pnpm test`, `time -p`, `time ( … )`, `cd x && time …`, `nice time …`; так же в правиле группы.
  Цена: проверка с аргументом-словом `time` и чтением `${pipestatus[1]}` в zsh получает лишний отказ
  (`time.test.ts` — не слово `time`, пропуск).
- **Код читается так, как его читает shell** (`readable`): без комментария, без одинарных кавычек и без `\$`. Так
  `echo \${pipestatus[1]}`, `{ …; echo 'EXIT=$?'; } | tail` и `echo EXIT=\$?` — отказ. `$?` в скрипте нового shell-а в
  двойных кавычках (`ssh pc "{ … > o.log; echo EXIT=$?; } | tail"`) не засчитывается: его подставляет shell строки
  (`expanded` в `pipeLoss`); в одинарных — засчитывается.
- **Порядок разделов**: раздел 8 (implementer не ждёт CI) перенесён перед отказом раздела 2, так что
  `until gh pr checks 5 … | grep -qv PENDING; do sleep 30; done` у implementer-а отказывается как `ci-poll-implementer`;
  у главной Session тот же цикл по-прежнему встречает правило pipe. Известный предел записан в шапке раздела 8 и на
  странице: цикл над `gh api …/check-runs`, `gh api …/actions/runs` или `gh pr status` проходит.
- **Корпус**: 186 команд (+7 форм `time`, `\$`, одинарных кавычек и `ssh "…$?…"`; у main и у ветки — отказ).
  Выборка — по-прежнему 6 из 100 отказов.
- **Red first**: новые case-ы на guard-е раунда 9 (564a810e9) — exit 1, 11 FAIL; после — exit 0, 337 ok.
- **Mutation testing раунда 10**: 6 mutant-ов, все красные. Q01 `time` не ищется; Q02 `time` сбрасывает и в bash; Q03
  текст хранит `\$`; Q04 `$?` группы засчитывается в скрипте в двойных кавычках; Q05 правило группы читает одинарные
  кавычки; Q06 правило группы не видит `time`. Перенос раздела 8 держит case
  `implementer: an until loop over gh pr checks with a pipe` (на guard-е раунда 9 — `pipe-exit-code`).
- Текст правил (`common.md`) не менялся: стартовый контекст implementer-а — 14 988 из 15 000 token-ов.
