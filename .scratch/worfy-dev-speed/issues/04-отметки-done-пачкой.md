# 04: Отметки done пачкой — один documents PR на Wave или раз в час

Type: task
Status: open
Blocked by: нет — плюс вне Epic-а worfy-harness-guarantees 05 (PR #2398 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 5; «Откуда», «Documents PR»; «Ticket-ы», 04; «Риски»
(«Отметка done приходит позже»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: `land`). Платформенный PR (скрипт Harness): Windows
verdict до merge.

## Что сделать

`land` открывает один documents PR на свой запуск (`harness/bin/land:95-117`): Evidence из `prs[].evidence`,
`ticket done`, шаг review Code story, файлы `prs[].files`, проверка privacy, commit, push, `gh pr create`. Orchestrator
запускает `land` на каждый PR отдельным state-файлом, и documents PR выходит на каждый merge: 366 PR `land-docs/` за
месяц, 47 % всех merged PR — документы.

1. **Очередь отметок.** После merge `land` кладёт запись documents PR (то, что сейчас собирает `docsEntry`,
   `:1086-1100`) в общую очередь машины — файл в папке состояния gate-а рядом с `main-red-<key>.json` (`markMain`),
   `docs-queue-<key>.json`, под тем же замком main branch, что держит `land`. Documents PR в этом запуске не
   открывается; строка вывода `docs queued: #N (<epic> NN); pending N, oldest M min`.
2. **Сброс.** `land --docs-flush [-C <repo>]` — один documents PR на все записи очереди, тем же путём, что сейчас
   (worktree `<state>.docs`, ветка `land-docs/<time>`, Evidence, `ticket done`, шаг review Code story, файлы, privacy
   check, `story-check`), merge по `ci_check`. Записи уходят из очереди только после merge documents PR; закрытый без
   merge PR возвращает их в очередь (как сейчас «gets a new branch and a new PR»).
3. **Когда сбрасывать.** `--watch` сам вызывает сброс, когда самой старой записи ≥ 60 min. Skill `epic-wave`, раздел 4
   «Merge with land» и раздел 5: Orchestrator сбрасывает очередь в конце Wave и до расчёта следующей Wave (раздел 1),
   чтобы `Blocked by` следующей Wave читал `done`. Флаг `--docs now` — прежнее поведение для одного запуска (main-fix,
   срочный Ticket).
4. **Видимость между merge и сбросом.** `harness/bin/epic-status` читает очередь и показывает Ticket как
   `merged (done pending #N)`, в `--json` — поле `donePending`. Проверка «Ticket stayed claimed» Autopilot-а
   (`src/shared/autopilot/continuation.ts`) не считает такой Ticket застрявшим.
5. Silent mode и `tickets_root` null — без изменений: documents PR там нет.
6. Тексты: шапка `land`, `harness/bin/TICKETS.md` (если описывает момент `ticket done`), skill `epic-wave`; feature page
   о `land` (`docs/features/gate-and-github.md`, найти при claim).

## Где в коде

- `harness/bin/land` (шапка `:1-205`, `docsEntry` `:1086`, `openDocsPr` `:1394`, `landDocs` `:1468`, `markMain` `:597`)
- `harness/bin/tests/land.test.sh`, `land-story.test.sh`, `land-world.sh`
- `harness/bin/epic-status`, `harness/bin/tests/epic-status.test.sh`
- `src/shared/autopilot/continuation.ts` и его test
- `harness/skills/epic-wave/SKILL.md` (раздел 1, раздел 4 «Merge with land» `:1260`, раздел 5 `:1951`)
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `land.test.sh`: два запуска `land` по одному PR — ни одного documents PR, в очереди две записи; `--docs-flush` —
      один documents PR с Evidence, `ticket done` и шагом review Code story обоих Ticket-ов — красный на старом
      `land`, exit 0 после.
- [ ] `land.test.sh`: documents PR закрыт без merge — записи снова в очереди; `--watch` со сдвинутыми часами (запись
      старше 60 min) сбрасывает сам; `--docs now` — прежнее поведение — exit 0.
- [ ] `epic-status.test.sh`: Ticket из очереди — `merged (done pending #N)`, `--json` даёт `donePending` — exit 0.
- [ ] Test `continuation.ts`: Ticket с `donePending` не считается застрявшим — `pnpm test -- <файл>` exit 0.
- [ ] `agents-text.test.sh`: `epic-wave` велит сбрасывать очередь в конце Wave и до расчёта следующей — exit 0.
- [ ] Mutation testing reviewer-а: снятие сброса по возрасту и возврата записей при закрытом PR краснит test.
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
- [ ] Доля documents PR после merge — Ticket 10 (цель ≤ 20 %, база 47 %).

## Итог
