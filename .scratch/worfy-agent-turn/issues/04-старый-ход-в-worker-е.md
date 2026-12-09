# 04: Старый ход из файлов — чтение в worker-е индекса, Codex по запросу

Type: task
Status: claimed 2026-12-09T04:27Z
Branch: worfy-agent-turn/04
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решение», 5; «Решено советником» («Объём», «Codex»); «Решения по
реализации» («Worker индекса»); «Решения по test-ам», Contract и «Бюджеты» (main thread); истории 3, 7; «Риски»
(«Объём», «Codex»); «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Session view и view Subagent-а разбирают transcript в main process (`src/main/ipc/claude-home.ts`, `TranscriptRead`
  и чтение рядом с ним). ADR-0116, пункт 7: тяжёлое чтение — в worker индекса transcript-ов
  (`docs/adr/0116-main-thread-budget.md:69-72`).
- Worker индекса уже читает файлы transcript-ов и дочитывает только новое
  (`src/main/usage/transcript-index/worker.ts`, `protocol.ts`, `client.ts`).
- Файл Subagent-а называет `agentId` в результате вызова `Agent` (`src/shared/transcript/parse.ts:128`). Файлы
  Subagent-ов одного хода — до 72 MB; самый большой ход замера — 5638 вызовов.
- Место хода в файле Run history ищет делением файла пополам по времени (`src/main/flight-recorder/wave-prompts.ts:5-7`).
- Codex: старый ход читает короткий `codex app-server`, как Flight Recorder (`src/main/vendors/codex/history.ts:1-4`);
  начало, конец и длительность хода сейчас выбрасываются (`history.ts:176-192`). Transcript-а Subagent-а Codex нет
  (`src/main/vendors/codex/subagents.ts`).

## Что строить

1. Запрос «ход N Session S» (по времени начала или id сообщения) уходит в worker индекса; worker находит место хода в
   файле делением пополам по времени, читает ход и файлы его Subagent-ов и строит модель хода функцией Ticket-а 01.
2. В renderer уходит готовая модель, не события; push — не чаще раза в секунду.
3. Codex — только по запросу человека, коротким `codex app-server`; ход Codex возвращает начало, конец и длительность.
   Subagent Codex в старом ходе — одна полоса без шагов.
4. Main thread не разбирает файлы хода.

## Где в коде

- `src/main/usage/transcript-index/worker.ts`, `protocol.ts`, `client.ts`, `parsers.ts`, `agents.ts` — чтение хода в
  worker-е
- `src/main/flight-recorder/wave-prompts.ts` — образец поиска места по времени
- `src/main/ipc/claude-home.ts`, `src/shared/ipc/claude-home.ts` — канал запроса хода
- `src/main/vendors/codex/history.ts` — времена хода Codex
- `test/contract/agent-turn-read.test.ts` (новый), `test/contract/transcript-index-worker.test.ts`,
  `test/contract/codex-history.test.ts`, `test/unit/codex-history.test.ts`

## Test-ы

- Contract: worker читает ход из файла Session с двумя Subagent-ами (один закончил после следующего сообщения); ход в
  середине большого файла находится по времени; push не чаще раза в секунду; ход Codex с началом, концом и
  длительностью на fake `codex app-server`.
- Main thread: чтение большого хода идёт в worker-е (`test/contract/main-thread-budget.test.ts` зелёный).

## Готово, когда

- [ ] Contract test чтения хода с Subagent-ами и поиска по времени зелёный.
- [ ] Contract test Codex: ход с временами, Subagent — одна полоса без шагов.
- [ ] `pnpm test:perf` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
