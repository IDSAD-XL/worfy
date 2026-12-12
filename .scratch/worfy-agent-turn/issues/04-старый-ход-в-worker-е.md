# 04: Старый ход из файлов — чтение в worker-е индекса, Codex по запросу

Type: task
Status: done 2026-12-09T05:48Z
PR: #2822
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-turn-read.test.ts` exit 0 · mac - · f0e536798a0cd04edf281113d924a2bc427ac39b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-turn-read.test.ts` exit 0 · mac - · a67d6efe8b93ae3b80ea611168771061e87a6fc4
  - evidence: review pass · PR #2822 · - - · 2cbe8dcb173bfa678c266f5f5a2ed5cd9b04ec36
- [ ] Contract test Codex: ход с временами, Subagent — одна полоса без шагов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-turn-read.test.ts test/unit/codex-history.test.ts` exit 0 · mac - · f0e536798a0cd04edf281113d924a2bc427ac39b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-turn-read.test.ts test/unit/codex-history.test.ts test/contract/codex-compat.test.ts` exit 0 · mac - · a67d6efe8b93ae3b80ea611168771061e87a6fc4
  - evidence: review pass · PR #2822 · - - · 2cbe8dcb173bfa678c266f5f5a2ed5cd9b04ec36
- [ ] `pnpm test:perf` — exit 0.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · f0e536798a0cd04edf281113d924a2bc427ac39b
  - evidence: review pass · PR #2822 · - - · 2cbe8dcb173bfa678c266f5f5a2ed5cd9b04ec36
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48232907292/job/148067591898 · ci - · 2cbe8dcb173bfa678c266f5f5a2ed5cd9b04ec36

## Итог

**Чтение в worker-е.** Новый модуль `src/main/usage/transcript-index/turns.ts`. `readAgentTurn(path, question)`
(`:118`) — вопрос `agentTurn` индекса transcript-ов (`protocol.ts:51`, `:134`; `client.ts:21`), в приложении он идёт в
worker. Ход задаётся временем сообщения человека (`at`; берётся первый ход, который начинается в это время или позже)
или `uuid` записи сообщения (`timeOfRecord`, `:90`, — поиск по всему файлу). Место хода в файле ищет `startNear`
делением файла пополам по времени, от `DISORDER_MS` до начала хода (`:122`); `startNear` из
`src/main/flight-recorder/wave-prompts.ts:77` теперь экспортирован. Записи читаются кусками по 1 MB до следующего
сообщения человека. Дальше — только task-notification-ы background Subagent-ов этого хода, пока каждый не закончил или
не кончился файл (`subagentEnds`, `:174`). Поэтому Subagent, который закончил после следующего сообщения, получает своё
время конца и отметку `afterTurnEnd`. Модель строит `agentTurns` Ticket-а 01. Шаги каждого Subagent-а — ходы его
собственного transcript-а (`subagents/agent-<id>.jsonl` или папка workflow run-а; `subagentFile`, `:194`;
`subagentTurns`, `:208`).

**Что уходит в окно.** Готовая модель, не события: `turnForWindow` (`:52`) убирает `input` вызова, режет главный
аргумент и первую строку результата до 500 символов, сообщение человека — до 2000. Схема ответа —
`agentTurnAnswerSchema` (`src/shared/ipc/claude-home.ts:525`): `found`, `vendor`, `turn`, `next` (начало следующего
хода), `subagents` (`taskId`, `agentId`, `turns` — шаги или `null`).

**Каналы.** `claudeHome.agentTurn` (`src/shared/ipc/claude-home.ts:540`; обработчик — `src/main/ipc/claude-home.ts:676`)
отдаёт ход. `claudeHome.watchAgentTurn` / `unwatchAgentTurn` / `agentTurnPushed` (`src/shared/ipc/claude-home.ts:552-554`) присылают его заново,
когда растут файлы Session: планировщик push-ей шлёт ключ не чаще раза в секунду. Main передаёт worker-у путь
transcript-а и вопрос (`turnOf`, `src/main/ipc/claude-home.ts:613`; порт приложения `appTurnIndex`, `:746`) и сам файлы
хода не разбирает. Каналы `local`: Sequence на Linked machine вне Epic-а (spec, «Не в этом Epic-е»). Поле `account` и
остальное, что добавил worfy-accounts 02, не тронуты.

**Codex.** `codexTurnReader` (`src/main/vendors/codex/history.ts:343`) читает `thread/read` коротким `codex app-server`
только из `claudeHome.agentTurn`, то есть по запросу человека, и только для thread-а, который назвал последний список
Codex Session-ов Project-а. Подписка Codex не спрашивает: для Codex Session она отвечает `found: false`.
`codexOldTurn` (`:299`) строит модель и кладёт на ход времена Codex: начало `startedAt`, конец `completedAt`, в
`result` раздела — `durationMs` и статус (`completed`, `failed`, `interrupted`). Если в один ход Codex вписано второе
сообщение, начало получает первый ход worfy, конец и `result` — последний. Subagent Codex — одна полоса без шагов
(`turns: null`).

**Test-ы.** `test/contract/agent-turn-read.test.ts` (новый, 10 test-ов):

- ход с двумя Subagent-ами в worker-е, собранном как в приложении;
- поиск по `uuid` и следующий ход;
- ход в середине файла больше 10 MB: прочитано меньше четверти файла;
- обрезка аргумента;
- main не строит модель сам;
- push не чаще раза в секунду: часы test-а, 40 записей раз в 100 ms;
- Codex только по запросу;
- ход Codex с временами и прерванный ход на fake app-server (скрипт `test/fixtures/codex-scripts/turn-times.jsonl`).

`test/unit/codex-history.test.ts` — второе сообщение в ходе Codex, ход `inProgress` и `failed`, Subagent Codex — одна полоса без шагов. Скрипт fake app-server-а играет только формы записей закреплённой версии Codex (`test/contract/codex-compat.test.ts`), а в них нет item-а Subagent-а в `thread/read`. Поэтому Subagent Codex проверяет unit test на объекте в коде test-а.
`test/contract/claude-home-registry.test.ts` — в списке каналов домена три новых.

Mutant-ы, каждый красный:

- `subagentEnds` не вызывается — красный test двух Subagent-ов;
- `startNear(path, -Infinity)` (чтение с начала файла) — красный test большого файла: 8,4 MB из 16,5;
- `COLLECT_MS` и `GAP_MS` планировщика по 100 ms — красный test push-а: 100 ms между push-ами;
- времена Codex не кладутся — красные оба test-а Codex.
