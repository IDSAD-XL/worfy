# 04 — Subagent-ы и сигналы Binding-ов в worker индекса transcript-ов

Type: task
Status: done 2026-12-01T20:45Z
PR: #2501
Branch: worfy-perf/04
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts test/contract/claude-home-subagents.test.ts` exit 0 · mac - · 551514632c3bd682786ad60551578a73f3801ff7
  - evidence: review pass · PR #2501 · - - · dcf7af5a1ced497153182a5cc38c57c805a3742e
- [ ] Contract test: вызов `claudeHome.subagents` без изменений файлов не делает в main ни stat, ни чтения файлов
      агентов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-subagents.test.ts` exit 0 · mac - · 551514632c3bd682786ad60551578a73f3801ff7
  - evidence: review pass · PR #2501 · - - · dcf7af5a1ced497153182a5cc38c57c805a3742e
- [ ] Contract test: строка, дописанная в файл агента, видна в следующем ответе; transcript 142 MB не читается в
      память целиком.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-subagents.test.ts` exit 0 · mac - · 551514632c3bd682786ad60551578a73f3801ff7
  - evidence: review pass · PR #2501 · - - · dcf7af5a1ced497153182a5cc38c57c805a3742e
- [ ] Сценарии «Subagent-ы» и «сигналы Binding-ов» budget test-а: p99 ≤ 50 ms, ни одного блока > 200 ms на
      heavy-user fixture; их файлы в `test/perf/known/` удалены; числа до и после — в «Итог».
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 551514632c3bd682786ad60551578a73f3801ff7
  - evidence: review pass · PR #2501 · - - · dcf7af5a1ced497153182a5cc38c57c805a3742e
- [ ] Auto-archive читает сигналы Binding-ов тем же путём и решает так же; его test-ы зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/layout-archive.test.ts test/contract/main-archive-wiring.test.ts test/unit/archive-rule.test.ts test/contract/bindings.test.ts` exit 0 · mac - · 551514632c3bd682786ad60551578a73f3801ff7
  - evidence: review pass · PR #2501 · - - · dcf7af5a1ced497153182a5cc38c57c805a3742e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46737622481/job/142977528479 · ci - · dcf7af5a1ced497153182a5cc38c57c805a3742e

## Итог

- **Где читаются файлы.** Новый модуль `src/main/usage/transcript-index/agents.ts` (`AgentFiles`): одна запись на файл —
  transcript Session-а, transcript Subagent-а, meta, journal run-а — с курсором `tail.ts` и тем, что из строк сделали оба
  разбора: дерево Subagent-ов (`src/shared/transcript/subagents.ts`) и сигналы Binding-ов (`src/shared/binding/signals.ts`).
  Строка читается один раз для обоих. Файл читается дальше от курсора, только если изменился его stamp (size, mtime).
  В worker-е stamp-ы и имена папок берутся из `TranscriptIndex` PR #2482 (`indexedAgentFs` в `protocol.ts`): они
  перечитываются только по событию файловой системы или при sweep-е раз в 15 минут. Путь вне `<home>/projects` (событий
  о нём нет) смотрится при каждом вопросе.
- **Протокол.** Три вопроса worker-а: `subagents(path, known)`, `bindingSignals(path, known)`, `bindingFile(path, subagent)`
  (`protocol.ts`, `client.ts`). Ответ несёт версию; вопрос с текущей версией получает `answer: null`, и main отдаёт
  объект, который у него уже есть (`KnownAnswers`), без копии. Версия меняется, когда изменилась любая запись ответа или
  имена папки; в версии есть метка экземпляра, так что worker, запущенный заново, не совпадёт со старой версией.
- **Main.** `SubagentReader` и `BindingSignalReader` (`src/main/claude-home/`) — только сторона вопроса. Main сам читает
  лишь `sessions/<pid>.json` (жив ли процесс Session-а), как раньше. В приложении оба reader-а идут через worker
  (`appAgentIndex` — ленивый import `app-index.ts`): `claudeHome.subagents`, `bindings.signals`, auto-archive
  (`src/main/index.ts`) и Limits ledger (`src/main/ipc/ledger.ts`). Reader без порта (test-ы) читает в своём потоке через
  тот же `AgentFiles` без событий: имена и stamp-ы при каждом вопросе. Если worker не стартовал, fallback
  `withFallback` отвечает тем же кодом в main, с watch-ем.
- **Main thread не держится долго.** `AgentFiles` читает куски по `TAIL_CHUNK_BYTES` (256 KB) и каждые 8 ms отдаёт
  event loop (`setImmediate`); файлов агентов одновременно — не больше 8.
- **Тот же ответ.** Старые reader-ы скопированы как были в `test/contract/agents-before-04.ts`. На копии synthetic Claude
  home и на heavy-user fixture масштаба 0,02 ответ нового пути через настоящий worker равен старому — дерево, статусы
  Subagent-ов, сигналы Binding-ов (`transcript-index-worker.test.ts`).
- **Budget test, до и после.** До (CI, из `test/perf/known/04-subagents.ts` и брифа): subagents p99 135,6–168,9 ms, max
  249–368,5 ms; binding-signals p99 24,2–76,6 ms, max 78,9–153,2 ms. До (Mac, `pnpm test:perf`, скорость машины
  10,3 ms): subagents 44,7/137,1 ms, binding-signals 6,1/68,6 ms. После (Mac, весь `pnpm test:perf`, скорость 10,5–10,7
  ms): subagents 2,2/2,5 ms, binding-signals 2,4/2,6 ms, auto-archive 2,3/2,6 ms. Файл
  `test/perf/known/04-subagents.ts` удалён; у binding-signals файла не было. Числа CI после — в CI run-е PR.
- **Красный test сначала — мутантами.** Test-ы написаны после кода, поэтому красный показан на копиях кода:
  без проверки stamp-а — 3 test-а красные; новая версия на каждый вопрос и обратный порядок агентов — 6 test-ов
  красные в `claude-home-subagents.test.ts` и `transcript-index-worker.test.ts`. Код возвращён, `cmp` с копией — равны.
- **Вне следа.** `src/main/usage/transcript-index/index.ts` (`begin()` стал public — его зовёт `indexedAgentFs`),
  `src/main/index.ts` и `src/main/ipc/ledger.ts` (reader-ы auto-archive и Limits ledger идут через worker),
  `test/unit/subagents.test.ts` (метода `files(folder)` больше нет), `docs/features/workflow.md` (раздел Binding).
- **Цена.** Записи `AgentFiles` в worker-е не выбрасываются, пока он жив: Session-ы, которые больше не спрашивают,
  держат память. Так было и у старых reader-ов в main. На диск записи не сохраняются: после перезапуска worker читает
  transcript-ы заново (в worker-е, не в main).
- **Проверки.** `pnpm typecheck` exit 0; `pnpm lint` exit 0; test-ы модулей (31 файл unit и contract, список через
  `grep -rlE`) exit 0; test-ы auto-archive и Binding-ов (`layout-archive`, `main-archive-wiring`, `archive-rule`,
  `codex-binding`, `bindings`, `usage-service`, `main-clock`) exit 0; `pnpm test:perf` exit 0; gate fast на 551514632 —
  exit 0, `[gate] green (fast)`; `story-check` exit 0.
