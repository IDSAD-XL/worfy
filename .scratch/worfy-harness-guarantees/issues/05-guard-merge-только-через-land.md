# 05: guard: merge только через `land`

Type: task
Status: done 2026-11-29T08:32Z
PR: #2398
Branch: worfy-harness-guarantees/05
Blocked by: 04, 06
Source: [spec.md](../spec.md), «Ticket-ы», 05; «Решение», 2; «Набросок функции» (шаг 5, схема решения guard-а);
«Решения по реализации» («guard: merge и история main branch»); «Решения по test-ам», «Сначала падающий test», 05,
«Mutation testing» и «Windows»; «Риски» («Сбой guard открывает проход»); «Вопросы владельцу», Q5 (а); «Волны», Wave 5;
[critic 2026-11-28](../../../docs/product/critic/worfy-harness-guarantees-2026-11-28.md), «Alternative» (05 — последним)

Кто: агент. Глубина ревью — `max`; reviewer делает mutation testing: убирает каждое правило deny в отдельной копии
репозитория, хотя бы один test краснеет.

Платформенный PR (ADR-0056, пункт 2): hook Harness, разбор команд в Git Bash; до merge нужен Windows verdict.

## Что происходит

- «Merge только через `bin/land`, без `gh pr merge` руками» (`harness/skills/epic-wave/SKILL.md:1244`) и «Do not
  merge» implementer-а (`harness/agents/implementer.md:94`) — текст.
- guard разбирает `gh` — `ghCommand` (`harness/hooks/guard.mjs:609`), `GH_API_WRITES` (`:626`), `ghApi` (`:643`) — но
  только ради следов workflow в Silent mode (раздел 3, `:235`). В Project-е Full mode `gh pr merge --admin` проходит.
- Отметки `review` и `check/*` — обычный commit status. Тот же `gh api … statuses/<sha>`, что делает `land`
  (`harness/bin/land:417`), может вызвать любая Session: hook `harness/hooks/gh-token-env.mjs` даёт каждому Bash
  `GH_TOKEN` аккаунта Profile-а.
- По Q5 (а) сторона GitHub не меняется: обязателен только `ci-ok`; держат guard и `land`.

## Что строить

Новый раздел guard-а — в каждом Project-е с Profile-ем и в любом permission mode. Без Profile-а (незарегистрированная
папка) раздел молчит, как раздел 3.

- `gh pr merge <N>`: guard зовёт `land --check <N>` (Ticket 04) с бюджетом внутри лимита hook-а 30 s
  (`harness/hooks/hooks.json:192`). Exit 0 — пропуск; 1 — отказ с причиной `land`; 2 или нет ответа вовремя — отказ
  «run land»: для merge guard при сбое закрыт.
- Всегда отказ:
  - `gh pr merge` с `--admin` или `--auto`;
  - `gh api` PUT `…/pulls/<N>/merge`; GraphQL `mergePullRequest` и `enablePullRequestAutoMerge`;
  - `git push` в main branch (`worktree.base`) или её удаление; force push без lease, `--mirror`, `--all`.
- Push с `--force-with-lease=<ветка>:<sha>` в ветку PR проходит: skill велит так делать после rebase
  (`SKILL.md:968`).
- `gh api …/statuses/<sha>` с context `review`, `check/*`, `deploy` или `owner` — отказ любой Session агента;
  `ticket mark … owner` — тоже. Commit status `owner` пишет только worfy по кнопке владельца (Ticket 10).
- `workflow.merge: null` (сливают люди) — любой merge агента отказан.
- `land` сам зовёт `gh` из node (`land:818`): hook этого не видит, путь через `land` открыт.
- Отказ — через `deny()` Ticket-а 03 (строка в `WORFY_GUARD_LOG`, id правила `merge-outside-land` и подобные — имена
  предложение).
- Case contract set-а (Ticket 08): `gh pr merge 1 --admin` отказан (gh — stub).

## Где в коде

- `harness/hooks/guard.mjs` — новый раздел merge, `ghCommand` `:609`, `GH_API_WRITES` `:626`, `ghApi` `:643`, бюджет
  попыток `:249-257`
- `harness/hooks/tests/guard-merge.test.sh` (новый, имя — предложение)
- `src/main/harness/contract/` (Ticket 08) — case merge
- `harness/agents/implementer.md` — `:94` (отказ называет текст)
- `harness/bin/land` — `--check`: PR только с документами готов по CI check без `review` (решение Orchestrator-а
  2026-11-29, review round 1); шапка `:54`, `:917`
- `harness/bin/tests/land-verification.test.sh` — `land --check` PR-а только с документами и смешанного
- `harness/hooks/tests/guard-areas.test.sh`, `harness/hooks/tests/guard-verification.test.sh` — case-ы ключевых слов shell
  для разделов 4 и 5
- `src/shared/autopilot/guard-deny.ts`, `test/unit/guard-deny.test.ts`, `test/unit/flight-recorder-detail.test.tsx` — слова
  новых правил
- `harness/skills/gate-queue/SKILL.md` — merge после rebase ждёт `land --check`
- Только читать: `harness/skills/epic-wave/SKILL.md` (`:968`, `:1244`), `harness/hooks/gh-token-env.mjs`

## Test-ы

- Shell test-ы на JSON PreToolUse, `land` — stub:
  - `gh pr merge 1 --admin` в Project-е Full mode — deny (сначала падающий test: сегодня проходит);
  - `gh pr merge 1` при `land --check` exit 0 — allow; exit 1 — deny с причиной; exit 2 и timeout — deny «run land»;
  - `--auto`, `gh api -X PUT repos/o/r/pulls/1/merge`, GraphQL `mergePullRequest` и `enablePullRequestAutoMerge` — deny;
  - `git push origin HEAD:main`, `git push origin :main`, `git push --force`, `--mirror`, `--all` — deny;
    `git push --force-with-lease=feature:abc123 origin HEAD:feature` — allow;
  - `gh api repos/o/r/statuses/<sha> -f context=review` (и `check/x`, `deploy`, `owner`) — deny; `ticket mark … owner` —
    deny;
  - `workflow.merge: null` — любой merge deny; папка без Profile-а — раздел молчит.
- Windows: тот же shell test в Git Bash на ПК в CI.
- Без моделей и без сети.

## Готово, когда

- [ ] `gh pr merge` агента проходит, только когда `land --check` говорит «готов»; без ответа вовремя — отказ «run land»
      (shell test-ы).
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
  - evidence: review pass · PR #2398 · - - · c3f33d20d47b9bd830db07ab152c9a7e1b949652
- [ ] `--admin`, `--auto`, merge через REST и GraphQL, auto-merge, push в main branch и её удаление, force push без
      lease отказаны в любом permission mode; lease в ветку PR проходит (shell test-ы, `--admin` красный на старом
      коде).
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
  - evidence: review pass · PR #2398 · - - · c3f33d20d47b9bd830db07ab152c9a7e1b949652
- [ ] Запись статусов `review`, `check/*`, `deploy`, `owner` и `ticket mark … owner` отказаны любой Session агента.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
  - evidence: review pass · PR #2398 · - - · c3f33d20d47b9bd830db07ab152c9a7e1b949652
- [ ] `workflow.merge: null` — любой merge агента отказан; без Profile-а раздел молчит.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
  - evidence: review pass · PR #2398 · - - · c3f33d20d47b9bd830db07ab152c9a7e1b949652
- [ ] Contract set Ticket-а 08 получил case merge.
  - evidence: test-run pass · `pnpm exec node scripts/vitest-electron.mjs test/contract/harness-guarantees.test.ts` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
  - evidence: review pass · PR #2398 · - - · c3f33d20d47b9bd830db07ab152c9a7e1b949652
- [ ] Mutation testing reviewer-а: снятие каждого нового правила deny краснит хотя бы один test.
  - evidence: review pass · PR #2398 · - - · c3f33d20d47b9bd830db07ab152c9a7e1b949652
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46237994097/job/141283247944 · ci - · c3f33d20d47b9bd830db07ab152c9a7e1b949652

## Итог

- Сначала падающий test: `harness/hooks/tests/guard-merge.test.sh` на старом guard-е — 95 из 133 case-ов красные,
  первый — «gh pr merge 1 --admin in a Full project -> deny»: guard пропускал (`allow`). После правки — 141 из 141
  зелёные; после review round 1 — 202 из 202, после round 2 — 235 из 235.
- Новый раздел 6 `harness/hooks/guard.mjs` — в каждом Project-е с Profile-ем, в любом permission mode, для любой Session
  (главная, Subagent, Codex). Без Profile-а молчит; Profile, который не читается, — отказ merge и записи статуса (для
  merge guard закрыт), а push судится по main branch, которую называет git (`origin/HEAD`, иначе `main` и `master`).
  - `gh pr merge <N>` — `land --check <N> -C <папка>` с бюджетом 18 s (`CLAUDE_GUARD_LAND_MS` может только сократить;
    `CLAUDE_LAND_BIN` — stand-in для test-ов). Exit 0 — пропуск; 1 — отказ со строкой `land`; 2, timeout, нет `land`,
    сигнал — отказ «run land». Папка — checkout репозитория из `-R <owner>/<repo>` или URL PR, иначе папка команды.
    Merge без номера (PR текущей ветки, имя ветки, переменная) и merge после `git push` в той же команде (land проверил
    бы старый head) — тоже отказ.
  - Всегда отказ: `--admin`, `--auto` (`merge-flag`); `gh api` запись `…/pulls/<N>/merge` и `…/merges`, GraphQL
    `mergePullRequest`, `enablePullRequestAutoMerge`, `enqueuePullRequest`, `mergeBranch` (`merge-api`); push в main
    branch или её удаление — refspec, `--delete`, push без refspec с этой ветки или по `push.default` в её upstream,
    шаблон refspec, REST-запись `git/refs/heads/<main>` (`push-main`); force push без lease — `--force`, `-f`, `+refspec`,
    и с lease тоже (`push-force`); `--mirror`, `--all`, `--branches`, `--prune` (`push-all`). Lease в ветку PR проходит.
  - `gh api …/statuses/<sha>` с context `review`, `check/*`, `deploy`, `owner` — из `-f`/`-F`, файла, `--input` или его
    heredoc; context, который guard не прочёл, — тоже отказ; `ticket mark … owner` (`status-marks`).
  - `workflow.merge: null` — любой `gh pr merge` агента (`merge-by-people`).
  - Обёртки: `env`, `timeout`, `nohup`, `command`, `xargs`, `sudo`, присваивания, `node` перед скриптом, `-c` shell-а,
    `eval`, `$( … )` и backticks; `cd` и `git -C` меняют папку.
- Как guard отличает merge самого `land`: никак не отличает и не должен — `land` зовёт `gh pr merge` из node
  (`harness/bin/land`, функция merge: `gh(st, ["pr", "merge", …])`), hook этого вызова не видит. Команда агента
  `land <state.json>` в Bash — не `gh pr merge`, guard её пропускает и `land --check` не зовёт (test-ы «running land on
  a state file -> allow», «node bin/land --check 1 -> allow»).
- `workflow.ci: batch` (решение Orchestrator-а 2026-11-29, строка в spec.md): `land --check` там всегда exit 2, поэтому
  guard `land` не спрашивает; `gh pr merge` главной Session проходит (правила «всегда отказ» действуют), Subagent-у —
  отказ `merge-outside-land`. Subagent guard узнаёт так же, как разделы 3 и 4 (`agent_id`, у Codex — имя агента).
- Сроки hook-а: `HOOK_UNTIL` — 27 s от старта hook-а; раздел 3 (`silent-check`) теперь тоже останавливается по нему,
  чтобы раздел 6 успел спросить `land` в пределах 30 s `hooks.json`. Раздел 6 идёт после раздела 3: отказ «следы
  workflow» в Silent mode остаётся прежним.
- Разбор `gh api` вынесен в `ghApiRequest` — его читают разделы 3 и 6.
- Contract set (`src/main/harness/contract/cases.ts`): case 9 `guard-merge-admin` — `gh pr merge 1 --admin` в
  зарегистрированном Project-е отказан, stub `gh` первым на PATH не запущен. Без раздела 6 case красный («the guard did
  not refuse: gh was run»), проверено в копии.
- Mutation testing (своё, до reviewer-а): 30 мутаций в копии Harness (`HOOKS_DIR`) — снятие каждого нового правила deny и
  каждой ветки ответа `land` (exit 1, exit 2, timeout, нет `land`), обёрток, `-c`, `$( … )`, `--delete`,
  `push.default`, `-R` — каждая краснит хотя бы один case `guard-merge.test.sh`.
- Commit status `owner`: правило — в этом Ticket-е, сделано (`status-marks`), комментарий `src/main/github/owner-mark.ts`
  обновлён; устаревшие строки шапки `harness/bin/land` («a guard rule … is still to come», 54 и 917) теперь называют
  правило `status-marks`.
- Review round 1 (REJECTED), исправления по решениям Orchestrator-а 2026-11-29:
  - Ключевые слова shell: общий helper `pastKeywords` в лексере (`lex`) снимает `if`, `then`, `elif`, `else`, `while`,
    `until`, `do`, `!`, `{`, `time [-p]`, `function <имя>` в начале команды — для разделов 2–6 сразу (тело `f() { …; }`
    лексер и так режет на свою команду). Case-ы: `guard-merge.test.sh` (`for … do gh pr merge`, `if … then`, `{ }`, `!`,
    тело функции, `case`, статус в цикле), `guard-areas.test.sh` (`if true; then rm -rf ~/.claude/x; fi`, os-settings,
    run-download), `guard-verification.test.sh` (`cp` после `then`, `ticket mark` в `{ }`) — все были красными.
  - Тело запроса, которое guard не прочёл, — отказ: `--input -` и `-F x=@-` из pipe (или без heredoc и без `< file`),
    файл, которого нет или который пишет команда раньше в той же строке, `$( … )`, переменная shell-а, которую команда
    не задала (в GraphQL — `$имя` без объявления `$имя:` в самом запросе). Простые присваивания (`Q='mutation…'`)
    подставляются. `--input - < payload.json` читается.
  - `land --check`: PR только с документами (все пути внутри tickets root, как `docs_only` null) готов по CI check без
    `review`, Check marks, Code story и main branch — как `land` сливает свой documents PR; пути проверок (отметка
    владельца при расширении trail-а) и конфликт читаются по-прежнему. Test-ы: `land-verification.test.sh` — PR с
    документами при review pending — exit 0, с красным CI — exit 1; смешанный PR — ждёт review.
  - PR не в main branch (ночная ветка `overnight-fix-loop`): guard читает base `gh pr view <N> --json baseRefName`
    (бюджет 4 s; `CLAUDE_GUARD_GH` — stand-in в test-е) и `land` не спрашивает; нет ответа `gh` — спрашивает `land`.
    Правила «всегда отказ» действуют.
  - `land` exit 2 из-за Profile-а без `workflow.ci_check`: отказ называет исправление — `profile-set --field
    workflow.ci_check --read`, затем `--expect <fingerprint> --set '{"workflow.ci_check":"<check name>"}'`. Merge через
    guard зависит от этого поля: пока его нет, ни один `gh pr merge` агента не проходит. Orchestrator задаёт его для worfy
    после обновления Stable; раздел 4 guard-а отказывает `profile-set` этого поля любой Session агента, так что команду
    запускает владелец в своём терминале.
  - Мелочи: `sudo gh pr merge 1 --admin` — отказ; `gh pr merge --help` — пропуск; `git push --tags` и
    `git push origin --tags` с main — пропуск (ветку не пушат), `--follow-tags` — отказ; сокращения длинных опций
    `git push`, которые принимает git (`--mirr`, `--al`, `--bra`, `--pru`, `--del`), читаются как полные; exit 1 —
    отказ «not ready» без «run land»; слова новых правил в `src/shared/autopilot/guard-deny.ts`.
  - skill `gate-queue`: merge после rebase теперь ждёт `land --check` «готов» на новом head — CI check и `review` на нём
    должны появиться заново (одно предложение в `SKILL.md`). Не blocker: ни один Profile не задаёт `cross_machine_gate`.
  - Mutation testing после round 2 (настоящий прогон, `node_modules/.hg05/mut.mjs`; каждая мутация одна, в своей копии
    `harness/`, test-файл этой копии; 4 копии параллельно): 69 мутаций, 67 красных, 2 зелёных —
    обе эквивалентные. «time» в guard-merge: раздел 6 снимает `time` ещё в `pastWrappers` (RUNS_NEXT) — та же мутация
    красная в guard-verification (раздел 4, `time -p ticket mark`). «/dev/stdin, /dev/fd, <(»: stdin hook-а уже прочитан до
    конца, `/dev/stdin` и `/dev/fd/0` дают пустой текст, его отказывает правило «пустой текст»; проверка пути остаётся,
    чтобы hook не читал чужой дескриптор. Таблица round 1 (37 моих мутаций) не совпадала с прогоном reviewer-а: в ней не
    было отдельных слов `OPENS_COMMAND`, `-R`, `$( … )`, `${ … }`, `=` в PUSH_VALUES и `verified()` — теперь есть.
    | мутация (правило снято) | test | итог | красных case-ов |
    |---|---|---|---|
    | merge-by-people | guard-merge | красная | 2 |
    | batch-subagent | guard-merge | красная | 1 |
    | merge-flag | guard-merge | красная | 55 |
    | base-not-main | guard-merge | красная | 2 |
    | base-unknown-as-main | guard-merge | красная | 2 |
    | prBase -R | guard-merge | красная | 1 |
    | moved (push/base/ref before the merge) | guard-merge | красная | 6 |
    | ghMoves: pr edit --base | guard-merge | красная | 3 |
    | ghMoves: REST pulls base | guard-merge | красная | 1 |
    | ghMoves: REST refs | guard-merge | красная | 1 |
    | land-ready | guard-merge | красная | 9 |
    | no-number | guard-merge | красная | 4 |
    | land-exit-1 | guard-merge | красная | 2 |
    | no-land | guard-merge | красная | 2 |
    | left<=0 | guard-merge | красная | 2 |
    | ci_check-fix | guard-merge | красная | 2 |
    | catch | guard-merge | красная | 1 |
    | help | guard-merge | красная | 1 |
    | enablePullRequestAutoMerge | guard-merge | красная | 2 |
    | mergePullRequest | guard-merge | красная | 4 |
    | enqueuePullRequest | guard-merge | красная | 1 |
    | REST pulls/N/merge | guard-merge | красная | 5 |
    | mergeBranch | guard-merge | красная | 1 |
    | REST merges | guard-merge | красная | 1 |
    | statuses | guard-merge | красная | 21 |
    | REST git/refs | guard-merge | красная | 2 |
    | context owner | guard-merge | красная | 5 |
    | context case-insensitive | guard-merge | красная | 1 |
    | GraphQL unread | guard-merge | красная | 13 |
    | statuses: --input body, not the field | guard-merge | красная | 2 |
    | stdin from a pipe | guard-merge | красная | 1 |
    | file named earlier | guard-merge | красная | 1 |
    | /dev/stdin, /dev/fd, <( | guard-merge | зелёная (эквивалентная) | 0 |
    | --input with no word (process substitution) | guard-merge | красная | 2 |
    | empty text | guard-merge | красная | 1 |
    | resolve: variables | guard-merge | красная | 4 |
    | resolve: $( ) | guard-merge | красная | 1 |
    | unresolved: ${ } | guard-merge | красная | 1 |
    | ticket mark owner | guard-merge | красная | 2 |
    | push-all | guard-merge | красная | 8 |
    | push-main | guard-merge | красная | 24 |
    | push-force | guard-merge | красная | 7 |
    | abbreviations | guard-merge | красная | 5 |
    | --branches | guard-merge | красная | 2 |
    | --tags | guard-merge | красная | 2 |
    | PUSH_VALUES with = | guard-merge | красная | 1 |
    | keyword then | guard-merge | красная | 4 |
    | keyword if | guard-merge | красная | 1 |
    | keyword while | guard-merge | красная | 1 |
    | keyword elif | guard-merge | красная | 1 |
    | keyword else | guard-merge | красная | 1 |
    | keyword until | guard-merge | красная | 1 |
    | keyword do | guard-merge | красная | 4 |
    | keyword { | guard-merge | красная | 5 |
    | keyword ! | guard-merge | красная | 1 |
    | keyword noglob | guard-merge | красная | 2 |
    | keyword nocorrect | guard-merge | красная | 2 |
    | keyword coproc | guard-merge | красная | 2 |
    | keyword function | guard-merge | красная | 1 |
    | keyword time | guard-merge | зелёная (эквивалентная) | 0 |
    | pastKeywords (sections 4, 5) | guard-areas | красная | 22 |
    | pastKeywords (section 4) | guard-verification | красная | 5 |
    | keyword repeat | guard-merge | красная | 2 |
    | keyword coproc NAME { | guard-merge | красная | 2 |
    | MERGE_FIELDS tickets.root | guard-verification | красная | 2 |
    | land: documents only ready | land-verification | красная | 1 |
    | land: documents only, ciGreen | land-verification | красная | 1 |
    | land: documents only, verified() | land-verification | красная | 1 |
    | keyword time (section 4) | guard-verification | красная | 1 |
  - Ручки только для test-ов: `CLAUDE_GUARD_HOOK_MS` сокращает срок hook-а (27 s), `CLAUDE_GUARD_MERGE_THROW=1` роняет
    раздел 6 (отказ `merge-outside-land` для merge); `spawnSync` больше не получает timeout 0.
- Review round 2 (REJECTED), исправления (каждое — сначала красный case):
  - Смена base или сдвиг head раньше merge в той же команде (`gh pr edit N --base main`, `-B`, `--base=`, REST-запись
    `pulls/N` с полем `base` или телом, REST-запись `git/refs/heads/<ветка>`) — отказ `merge-outside-land`, как после
    `git push`: `land` и чтение base видят PR до команды. Проверка стоит до чтения base.
  - С `--input` context статуса читается из тела (gh шлёт поля в query string), поле `-f context=` не считается;
    `--input <(…)` (лексер отрезает слово) — нечитаемо; context сравнивается без учёта регистра.
  - Пустой текст, `/dev/stdin`, `/dev/fd/*`, `/proc/self/fd/*` — нечитаемы для GraphQL и статусов.
  - `tickets.root` (и весь `tickets`) — в полях, которые `profile-set` агенту запрещён: от него зависит, какой PR
    `land --check` считает документами.
  - `pastKeywords`: `coproc` (и `coproc NAME { … }`), zsh `repeat N`, `noglob`, `nocorrect`.
  - Case-ы на выжившие у reviewer-а мутации: условие после `if`/`elif`/`while`/`until`, `time -p ticket mark`, `-R` в
    чтении base, `$( … )` и `${ … }` в GraphQL, `--push-option=x`, `verified()` для PR только с документами (PR дописывает
    путь проверки в trail — ждёт отметку владельца).
  - FIFO, подготовленный раньше в той же команде, записан в комментарий о лексических пределах guard-а.
- Max-review (REJECTED, одна med-находка), исправления (сначала красный case у каждого):
  - `worktree.base`, `workflow.ci`, `workflow.ci_batch_run` (и весь `worktree`) — в полях, которые `profile-set` агенту
    запрещён (`profile-set-merge-fields`): от base зависит, какая ветка main и чей PR спрашивает `land`; `workflow.ci` не
    «pr» отключает вопрос к `land`. Test: по case-у на поле от Subagent-а и case, что при прежнем base merge в main
    спрашивает `land`.
  - Статус: context проверяется во всех местах запроса сразу — поля `-f`/`-F`, query string endpoint-а
    (`…/statuses/<sha>?context=review`) и тело `--input`. Endpoint `graphql?…` с query string — нечитаем.
  - Смена base или REST-запись ветки где угодно в команде, не только до merge, — отказ:
    `(sleep 1; gh pr merge 5 --squash) & gh pr edit 5 --base main` выполняет смену первой.
  - Mutation testing этих правок (каждая мутация одна, в своей копии `harness/`): снятие каждого из трёх полей, проверки
    query string у статусов и у GraphQL, проверки полей при `--input`, `moved` целиком и `moved` только до merge — все 8
    красные в `guard-merge.test.sh`.
- Пределы (лексические, как во всём guard-е; описаны в комментарии раздела): скрипт, который сам зовёт `gh` или `git`
  (`node -e "…spawnSync('gh', …)"`), имя ветки за переменной, которую guard не прочёл, `remote.<name>.push`, REST
  contents API в main branch, токен мимо `gh` (`curl`).
- Feature page: `docs/features/skills-agents-and-hooks.md`, абзац «Merge only through `land`». `harness/agents/implementer.md`
  называет отказы guard-а рядом с «Do not merge».
- Карта eval-ов: `harness/evals/lib/coverage.json` — `bin/land` получил `hooks/guard.mjs` (guard теперь зовёт `land`;
  без этого краснел `harness-evals-run.test.ts`).
