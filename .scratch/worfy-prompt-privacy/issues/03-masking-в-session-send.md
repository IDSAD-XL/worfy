# 03 — `Session.send`: Masking всего текста для агента, события только с placeholder-ами

Type: task
Status: open
Blocked by: 01, 04, 05
Source: [spec.md](../spec.md), «Ticket-ы», строка 3; «Решения по реализации» → «Где маскируется», «Таблица и
настройки» (журналы); решения советника 1, 3, 4; «Решения по test-ам», Seam 2; решение владельца Q3 и третий раунд
(события только с placeholder-ами); истории 23, 24, 25, 26, 30, 32; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Весь текст к агенту идёт через `send` Session (`src/main/agent/session.ts:486`): поле ввода, Card
  (`src/main/cards/ask.ts`), Autopilot (`src/main/autopilot/run.ts`), Orchestrator (`src/main/agent/orchestrator.ts`),
  Link. Драйверы — Claude Code (streaming input Agent SDK) и Codex (app-server, `turn/start` и `turn/steer`).
- Вложенный файл агенту отдаётся путём, агент читает его сам (`src/shared/agent/attachments.ts`, `messageText`).
- События Session идут каналом `agent.event` с меткой `project` (`src/shared/ipc/agent.ts:259`): их слышит и Linked
  machine.
- Ticket 04 даёт хранилище таблицы Session, Ticket 05 — настройки Masking Project-а; по умолчанию Masking выключен.

## Что строить

1. **Одна точка проверки — `Session.send` в main.** Текст маскируется по настройкам Project-а (Ticket 05) движком
   Ticket-а 01; таблица Session — в хранилище Ticket-а 04. Уже замаскированный текст проходит без изменений, новое
   найденное маскируется. Оба драйвера получают только замаскированный текст.
2. **События Session** (`prompt` и ответы агента) несут только замаскированный текст. Narrator Product Session, Flight
   Recorder и Code stories читают его же.
3. **Журналы worfy** пишут только замаскированный текст.
4. **Идентификаторы worfy не маскируются** (решение советника 3): имена Epic-ов, Ticket-ов, веток и пути Project-а в
   сообщениях, которые пишут Autopilot и Orchestrator, проходят как есть, даже если в них слово своего списка.
5. **Строка для модели** (решение советника 4): первое замаскированное сообщение Session получает одну короткую
   строку — значения вида `‹…›` скрыты человеком, их нужно оставлять как есть.
6. **Вложенный текстовый файл** (решение советника 1): worfy пишет замаскированную копию в свою папку данных и даёт
   агенту путь копии.
7. Настоящие значения в действия агента — файлы, команды, MCP — не подставляются.

## Где в коде

- `src/main/agent/session.ts` — `send`, точка Masking
- `src/main/agent/attachments.ts` — замаскированная копия вложения
- `src/shared/agent/attachments.ts` — `messageText`
- `src/main/vendors/claude/session.ts` — драйвер Claude Code
- `src/main/vendors/codex/session.ts` — драйвер Codex, `turn/start` и `turn/steer`
- `src/main/cards/ask.ts` — текст Card
- `src/main/autopilot/run.ts` — текст Autopilot
- `src/main/agent/orchestrator.ts` — текст Orchestrator
- `src/main/autopilot/journal.ts` — журнал Autopilot
- `src/shared/ipc/agent.ts` — событие `agent.event`
- `test/contract/masking-send.test.ts` — новый contract test с fake-драйверами Claude Code и Codex

## Готово, когда

- [ ] Contract test с fake-драйверами Claude Code и Codex: prompt с ключом из поля ввода, Card, Autopilot и вложения
      доходит до драйвера только placeholder-ами; уже замаскированный текст не меняется.
- [ ] Contract test: все события Session (`prompt` и ответы) несут только placeholder-ы; журнал Autopilot — тоже.
- [ ] Contract test: имя Epic-а, Ticket-а, ветки и путь Project-а в сообщении Autopilot не маскируются, даже когда в
      них слово своего списка.
- [ ] Contract test: строка о placeholder-ах есть в первом замаскированном сообщении Session и только в нём.
- [ ] Contract test: вложенный текстовый файл — агент получает путь замаскированной копии в папке данных worfy;
      оригинал не меняется.
- [ ] Contract test: при выключенном Masking (умолчание до Ticket-а 09) текст доходит до драйвера как раньше.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
