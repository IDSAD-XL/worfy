# 05: guard: merge только через `land`

Type: task
Status: claimed 2026-11-29T02:03Z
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
- Только читать: `harness/bin/land` (`--check`, Ticket 04), `harness/skills/epic-wave/SKILL.md` (`:968`, `:1244`),
  `harness/hooks/gh-token-env.mjs`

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
- [ ] `--admin`, `--auto`, merge через REST и GraphQL, auto-merge, push в main branch и её удаление, force push без
      lease отказаны в любом permission mode; lease в ветку PR проходит (shell test-ы, `--admin` красный на старом
      коде).
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
- [ ] Запись статусов `review`, `check/*`, `deploy`, `owner` и `ticket mark … owner` отказаны любой Session агента.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
- [ ] `workflow.merge: null` — любой merge агента отказан; без Profile-а раздел молчит.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
- [ ] Contract set Ticket-а 08 получил case merge.
  - evidence: test-run pass · `pnpm exec node scripts/vitest-electron.mjs test/contract/harness-guarantees.test.ts` exit 0 · mac - · 785e91268cc35a1e38edf9aeb63f462f08ec42b4
- [ ] Mutation testing reviewer-а: снятие каждого нового правила deny краснит хотя бы один test.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог

- Сначала падающий test: `harness/hooks/tests/guard-merge.test.sh` на старом guard-е — 95 из 133 case-ов красные,
  первый — «gh pr merge 1 --admin in a Full project -> deny»: guard пропускал (`allow`). После правки — 141 из 141
  зелёные.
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
- Отступление от текста Ticket-а: с `workflow.ci: batch` guard `land` не спрашивает и пропускает `gh pr merge` (правила
  «всегда отказ» действуют). `land --check` там всегда exit 2 («land merges on the CI check of a PR head, which only "pr"
  has»), и по букве Ticket-а guard отказал бы каждому merge такого Project-а — а skill `epic-wave` (раздел 4) и
  `ship-ticket` (шаг 9) ведут merge там руками.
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
  обновлён. Комментарий в шапке `harness/bin/land` («a guard rule … is still to come», строки 54 и 917) не правлен:
  `harness/bin/land` — путь проверки, а trail Ticket-а называет его только в пункте «Только читать», и guard раздела 4
  отказал бы правку. Его правит Orchestrator documents PR-ом или Ticket, чей trail называет `land`.
- Пределы (лексические, как во всём guard-е; описаны в комментарии раздела): скрипт, который сам зовёт `gh` или `git`
  (`node -e "…spawnSync('gh', …)"`), имя ветки за переменной, которую guard не прочёл, `remote.<name>.push`, REST
  contents API в main branch, токен мимо `gh` (`curl`).
- Feature page: `docs/features/skills-agents-and-hooks.md`, абзац «Merge only through `land`». `harness/agents/implementer.md`
  называет отказы guard-а рядом с «Do not merge».
- Карта eval-ов: `harness/evals/lib/coverage.json` — `bin/land` получил `hooks/guard.mjs` (guard теперь зовёт `land`;
  без этого краснел `harness-evals-run.test.ts`).
