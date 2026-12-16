# 06: Отказ guard-а и подсказка `land` называют `profile_propose`; Amendment ADR-0115

Type: task
Status: claimed 2026-12-16T01:29Z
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
- [ ] Shell test `guard-merge.test.sh`: `gh pr merge 1` при ответе `land` «names no workflow.ci_check» → отказ
      `merge-outside-land`, текст называет `profile_propose`.
- [ ] Остальные shell test-ы guard-а зелёные, `guard-marks.test.sh` тоже (id отказа не менялся).
- [ ] ADR-0115 несёт датированный Amendment: предложение агента, запись кликом владельца.
- [ ] `docs/features/skills-agents-and-hooks.md` называет `profile_propose`.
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
