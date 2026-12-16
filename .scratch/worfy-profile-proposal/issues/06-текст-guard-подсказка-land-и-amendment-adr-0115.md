# 06: Отказ guard-а и подсказка `land` называют `profile_propose`; Amendment ADR-0115

Type: task
Status: done 2026-12-16T02:11Z
PR: #3133
Branch: worfy-profile-proposal/06
Blocked by: 04, 05
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решения без владельца», D5 (часть текста), D6; «Решено при нарезке»
(«Текст guard-а не обещает tool там, где его нет»)

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `12ac5c3c9`.

- Отказ `profile-set-merge-fields` говорит агенту: «only the owner changes it, in the Edit profile form of worfy or in a
  terminal. Name the change and the reason in your report.» (`harness/hooks/guard.mjs:1794-1795`). Отказ один на все
  поля `MERGE_FIELDS` (`:1565`) и на целые объекты `workflow`, `tickets`, `worktree` (`:1566`).
- Подсказка при ответе `land --check` «names no workflow.ci_check» даёт владельцу команды `profile-set` для терминала
  (`:2359-2362`). Её проверяет test `harness/hooks/tests/guard-merge.test.sh:154-155`: ждёт в тексте
  `profile-set --field workflow.ci_check`.
- После Ticket-ов 02–05 у Session в приложении worfy есть `profile_propose` для шести полей
  (`PROFILE_PROPOSABLE_FIELDS`). Harness ставится и без приложения: там `worfy-canvas` у Session нет.
- Правило «агент не пишет поля условия merge» записано в ADR-0115 (`docs/adr/0115-harness-guarantees-in-hook-and-land.md:31-36`),
  раздел `## Amendments` — с `:129`. Feature page guard-а: `docs/features/skills-agents-and-hooks.md:399-401`, про
  подсказку `land` — `:436-438`.

## Что делаем

1. **Отказ guard-а.** Для поля из шести предлагаемых (`workflow.ci_check`, `workflow.merge`, `workflow.ci`,
   `workflow.ci_batch_run`, `worktree.base`, `tickets.root`) текст: «only the owner changes it. If this Session has the
   worfy-canvas tool profile_propose, propose it there (the owner accepts it in a card); otherwise name the change and
   the reason in your report.» Для `workflow.pipeline` и целых объектов текст прежний. Id отказа тот же.
2. **Подсказка `land`.** Вместо команд для терминала: предложи `workflow.ci_check` через `profile_propose`, если он у
   Session есть (владелец примет его в карточке); иначе владелец ставит поле в Edit profile (поле там после Ticket-а 01)
   или командой `profile-set` вне Session агента.
3. Список шести полей в `guard.mjs` — свой (Harness не читает код worfy). Комментарий рядом называет
   `PROFILE_PROPOSABLE_FIELDS` в `src/shared/ipc/profile-edit.ts`, чтобы правка одного списка напоминала о другом.
4. **Test-ы Harness** в `guard-merge.test.sh`: новый текст отказа для предлагаемого поля и прежний для
   `workflow.pipeline`; подсказка `land` называет `profile_propose`.
5. **Amendment ADR-0115**, датированный, в `## Amendments`: агент может предложить поле условия merge через
   `profile_propose`, но не записать его; запись — клик владельца Accept, main пишет через `profile-set` с проверкой
   schema и fingerprint; основание — ADR-0098 (`docs/adr/0098-approval-policy.md:68-70`). Другие ADR Ticket не правит.
6. **Feature page** `docs/features/skills-agents-and-hooks.md`: абзацы про отказ (`:399-401`) и подсказку `land`
   (`:436-438`) называют `profile_propose`.

## Готово, когда

- [ ] Shell test `guard-merge.test.sh`: `profile-set --field workflow.ci_check --set …` из Subagent-а → отказ
      `profile-set-merge-fields` с `profile_propose` в тексте; `--field workflow.pipeline` → отказ без него.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 1 before the guard change (7 failed), exit 0 after (303 passed) · mac - · d6aeccd4d654425d098f37ee127e5d6c8573e221
- [ ] Shell test `guard-merge.test.sh`: `gh pr merge 1` при ответе `land` «names no workflow.ci_check» → отказ
      `merge-outside-land`, текст называет `profile_propose`.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 1 before the guard change, exit 0 after · mac - · d6aeccd4d654425d098f37ee127e5d6c8573e221
- [ ] Остальные shell test-ы guard-а зелёные, `guard-marks.test.sh` тоже (id отказа не менялся).
  - evidence: test-run pass · `bash harness/hooks/tests/guard-marks.test.sh` exit 0 (40 passed); guard-areas, guard-silent, guard-pipe, guard-cache, calls, rules-hooks exit 0 · mac - · d6aeccd4d654425d098f37ee127e5d6c8573e221
- [ ] ADR-0115 несёт датированный Amendment: предложение агента, запись кликом владельца.
  - evidence: commit pass · worfy-profile-proposal/06: the guard refusal and the land hint name profile_propose · - - · d6aeccd4d654425d098f37ee127e5d6c8573e221
- [ ] `docs/features/skills-agents-and-hooks.md` называет `profile_propose`.
  - evidence: commit pass · worfy-profile-proposal/06: the guard refusal and the land hint name profile_propose · - - · d6aeccd4d654425d098f37ee127e5d6c8573e221
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца после обновления Harness: агент в Session делает `profile-set --field
      workflow.ci_check --set …`, guard отказывает и советует `profile_propose`; агент предлагает поле, появляется
      карточка, Accept пишет его, `profile --field workflow.ci_check` печатает значение. Проверка — в sandbox Project-е.

## Тесты

- `harness/hooks/tests/guard-merge.test.sh` — критерии 1–2 (extend: `:154-155`, `:466-470`).
- Брифу — все shell test-ы guard-а: `harness/hooks/tests/guard-merge.test.sh`, `harness/hooks/tests/guard-marks.test.sh`,
  и `test/unit/guard-deny.test.ts` (подпись id отказа не меняется, test должен остаться зелёным).

## Где в коде

- `harness/hooks/guard.mjs` — текст отказа (`:1794-1795`), подсказка `land` (`:2359-2362`)
- `harness/hooks/tests/guard-merge.test.sh`
- `docs/adr/0115-harness-guarantees-in-hook-and-land.md` — `## Amendments` (`:129`)
- `docs/features/skills-agents-and-hooks.md` — `:399-401`, `:436-438`

## Итог

- Сначала падающие: в `harness/hooks/tests/guard-merge.test.sh` новые проверки отказа для `workflow.ci_check` и для
  трёх полей цикла `:466-470`, и изменённая проверка подсказки `land` (`:155`, ждёт `profile_propose` вместо
  `profile-set --field workflow.ci_check`; изменение разрешено п. 4 Ticket-а). До правки guard-а — exit 1 (7 красных),
  после — exit 0 (303 зелёных). Проверки `workflow.pipeline`, целого `workflow` и смеси `workflow.ci_check` +
  `workflow.pipeline` зелёные и до правки: они держат прежний текст.
- `harness/hooks/guard.mjs`: свой список `PROPOSABLE_FIELDS` из шести полей, комментарий называет
  `PROFILE_PROPOSABLE_FIELDS` в `src/shared/ipc/profile-edit.ts`. Отказ `profile-set-merge-fields` говорит про
  `profile_propose`, только когда каждое названное поле предлагаемое; `workflow.pipeline`, целый объект или смесь с ними
  — прежний текст. Id отказа тот же. Подсказка при «names no workflow.ci_check»: `profile_propose`, если он у Session
  есть; иначе Edit profile или `profile-set` вне Session агента — без команд `--read`/`--expect` для терминала.
- ADR-0115: Amendment от 2026-12-16 в `## Amendments`; текст решения не тронут. Feature page
  `docs/features/skills-agents-and-hooks.md` — оба абзаца; перевод `docs/features/ru/` не правился (ADR-0088).
- Mutant-ы в копии Harness под `test-results/`: `workflow.pipeline` в списке, `every` → `some`, `profile_propose` убран
  из подсказки `land` — каждый даёт exit 1 у `guard-merge.test.sh`.
- Вне trail-а, не правилось: `harness/skills/epic-wave/step-2-dispatch.md:227` всё ещё посылает к «the Edit profile
  form of worfy or a terminal», без `profile_propose`.
