# 04 — Subagent-ы и сигналы Binding-ов в worker индекса transcript-ов

Type: task
Status: open
Blocked by: 01 — плюс вне Epic-а worfy-polish 193 (PR #2482 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Source: [spec.md](../spec.md), «Ticket-ы», строка 4; «Решения владельца», Q1 (часть 2); «Решено Orchestrator-ом»
(«Epic начинается после merge PR #2482»); «Решения по реализации» («Модули» → worker); «Решения по test-ам», «Данные
не меняются»; «Риски» («Перенос чтения меняет данные»); истории 1, 4, 17; «Волны», Wave 2

Кто: агент.

Глубина ревью: high (main process и worker).

## Что происходит

Строки — на `3526fb7cc`; после merge PR #2482 сверить заново.

- `claudeHome.subagents`: на каждый вызов main проходит всех агентов Session — stat, чтение meta, open, stat и чтение
  одного байта (`src/main/claude-home/subagents.ts:271`, `src/main/claude-home/tail.ts:93`). Первый вызов читает
  transcript 142 MB в один массив строк (`subagents.ts:80`); `thread.signals` копируется на каждом чтении
  (`subagents.ts:221`). На fixture это ~5–7 тысяч операций с файлами за 2 s.
- `bindings.signals`: на каждый вызов main открывает transcript Session и ~1700 файлов агентов
  (`src/main/claude-home/binding-signals.ts:58`). Тем же reader-ом читает auto-archive.
- `worfy-polish` 193 (PR #2482) строит worker индекса transcript-ов (`src/main/usage/transcript-index/*`): он читает
  transcript-ы по событиям файлов и хранит индекс на диске. Subagent-ы и Binding-и через него пока не идут.

## Что строить

1. **Деревья Subagent-ов считает worker**: он держит курсор каждого файла агента и читает только новые байты по
   событию файла. Main не делает stat и чтения на каждый вызов.
2. **Сигналы Binding-ов считает worker** из тех же курсоров; `BindingSignalReader` main берёт готовое.
3. **Ответ — только изменившееся.** Worker отдаёт версию дерева Session; вызов с той же версией ничего не копирует.
   Push в renderer — Ticket 05; здесь достаточно, чтобы ответ без изменений был дешёвым.
4. **Тот же ответ.** На одной fixture новый путь даёт те же Subagent-ы, их статусы и те же сигналы Binding-ов, что
   старый.
5. **Budget на heavy-user fixture** (Q2): сценарии «Subagent-ы» и «сигналы Binding-ов» budget test-а Ticket-а 01 —
   p99 блока main thread ≤ 50 ms и ни одного блока > 200 ms (в CI — порог из «Итог» Ticket-а 01). Их файлы в
   `test/perf/known/` удалены.

## Где в коде

- `src/main/usage/transcript-index/worker.ts`, `src/main/usage/transcript-index/protocol.ts`,
  `src/main/usage/transcript-index/client.ts`, `src/main/usage/transcript-index/parsers.ts` — worker PR #2482.
- `src/main/claude-home/subagents.ts` — сервис Subagent-ов.
- `src/main/claude-home/binding-signals.ts` — `BindingSignalReader`.
- `src/main/claude-home/tail.ts` — чтение хвоста файла.
- `src/main/ipc/claude-home.ts` и `src/main/ipc/bindings.ts` — обработчики каналов.
- `test/contract/claude-home-subagents.test.ts`, `test/contract/bindings.test.ts`,
  `test/contract/transcript-index-worker.test.ts` — test-ы.
- `test/perf/known/` — удалить файлы сценариев Subagent-ов и Binding-ов.
- `docs/features/sessions.md` — раздел о Subagent-ах, если он описывает, как они читаются.
- Read only: `src/main/layout/archive.ts`, `src/renderer/claude-home/subagents.ts`, `src/renderer/binding/store.ts`,
  `test/contract/perf/heavy-user.ts`.

## Test-ы

- Contract test «тот же ответ»: старый и новый путь на одной fixture дают равные деревья Subagent-ов и сигналы
  Binding-ов.
- Contract test: дописанная строка файла агента меняет дерево; второй вызов без изменений не читает файлов.
- Budget test Ticket-а 01: сценарии «Subagent-ы» и «сигналы Binding-ов».

## Готово, когда

- [ ] Contract test: на одной fixture новый путь даёт те же деревья Subagent-ов, их статусы и сигналы Binding-ов, что
      старый.
- [ ] Contract test: вызов `claudeHome.subagents` без изменений файлов не делает в main ни stat, ни чтения файлов
      агентов.
- [ ] Contract test: строка, дописанная в файл агента, видна в следующем ответе; transcript 142 MB не читается в
      память целиком.
- [ ] Сценарии «Subagent-ы» и «сигналы Binding-ов» budget test-а: p99 ≤ 50 ms, ни одного блока > 200 ms на
      heavy-user fixture; их файлы в `test/perf/known/` удалены; числа до и после — в «Итог».
- [ ] Auto-archive читает сигналы Binding-ов тем же путём и решает так же; его test-ы зелёные.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
