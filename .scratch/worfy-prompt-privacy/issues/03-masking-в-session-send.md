# 03 — `Session.send`: Masking всего текста для агента, события только с placeholder-ами

Type: task
Status: done 2026-12-05T02:53Z
PR: #2645
Branch: worfy-prompt-privacy/03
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0 · mac - · 8c775b91472af610e3b0648e69de19fe0240b324
  - evidence: review pass · PR #2645 · - - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a
- [ ] Contract test: все события Session (`prompt` и ответы) несут только placeholder-ы; журнал Autopilot — тоже.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0 · mac - · 8c775b91472af610e3b0648e69de19fe0240b324
  - evidence: review pass · PR #2645 · - - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a
- [ ] Contract test: имя Epic-а, Ticket-а, ветки и путь Project-а в сообщении Autopilot не маскируются, даже когда в
      них слово своего списка.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0 · mac - · 8c775b91472af610e3b0648e69de19fe0240b324
  - evidence: review pass · PR #2645 · - - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a
- [ ] Contract test: строка о placeholder-ах есть в первом замаскированном сообщении Session и только в нём.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0 · mac - · 8c775b91472af610e3b0648e69de19fe0240b324
  - evidence: review pass · PR #2645 · - - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a
- [ ] Contract test: вложенный текстовый файл — агент получает путь замаскированной копии в папке данных worfy;
      оригинал не меняется.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0 · mac - · 8c775b91472af610e3b0648e69de19fe0240b324
  - evidence: review pass · PR #2645 · - - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a
- [ ] Contract test: при выключенном Masking (умолчание до Ticket-а 09) текст доходит до драйвера как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0 · mac - · 8c775b91472af610e3b0648e69de19fe0240b324
  - evidence: review pass · PR #2645 · - - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47463765516/job/145500799037 · ci - · 9a0cdc6959e9313e8b4a00b6a012196360d9ae6a

## Итог

`Session.send` — единственная точка Masking всего текста для агента. Сообщение маскируется до очереди, до события
`prompt` и до драйвера, поэтому очередь, события и оба драйвера видят только placeholder-ы:

- `src/main/agent/session/masking.ts` — новый модуль. `SessionMasker` одной Session: настройки Project-а читаются на
  каждое сообщение, движок Ticket-а 01 маскирует текст, таблица лежит в хранилище Ticket-а 04 под id Session у Vendor-а.
  Пока Session этого id не знает (Codex называет thread только в `init`), таблица ждёт в памяти, а `rekey` переносит её
  под настоящий id. Там же строка для модели (`MODEL_LINE`), замаскированная копия вложения и `workflowIdentifiers`.
- `src/main/agent/session.ts` — `send` маскирует сообщение первым шагом; `deliver` добавляет строку для модели только в
  сообщение драйверу, событие `prompt` её не несёт; `init` переносит таблицу; side question (`/btw`) маскируется тоже.
  Новые `agentText(text)` (текст, каким его получит агент) и `keepUnmasked(names)`.
- `src/main/agent/session/registry.ts` — новый параметр `masking`: каждая Session получает свой `SessionMasker`.
- `src/main/agent/app-registry.ts` — `appSessionMasking()`: Project по cwd Session, `projectMaskingSettings` Ticket-а 05,
  единственный `appMaskingStore()`, копии вложений — `<папка данных>/attachments/masked`. Там же
  `pruneMaskingTables`: один раз, когда создаётся реестр, удаляет таблицы Session-ов без истории (решение советника 2).
- `src/main/actions/launch.ts` — «Ship ticket» и «Run wave» называют Session идентификаторы Epic-а
  (`keepUnmasked`); «Run wave» отдаёт Autopilot замаскированный текст: его пишет `wave-started` и по нему run находит
  свой `prompt`.
- `src/main/autopilot/run.ts` — сообщение gate queue журналируется и ищется в событиях замаскированным.
- `test/contract/masking-send.test.ts` — Seam 2 на настоящих драйверах Claude Code и Codex с fake-агентом и fake
  app-server; `test/contract/autopilot-faults-setup.ts` получил опции `masking` и `runWave`; два новых сценария fake —
  `masking-three-turns.jsonl` (три хода).

Решено по ходу, где Ticket молчит:

- **Идентификаторы worfy.** Не маскируются: cwd Session (путь Project-а), имя slash command в начале сообщения
  (`/имя`, за которым пробел или конец: путь вроде `/var/log/app.log:3:…` командой не считается) и имена, которые
  отправитель назвал через `keepUnmasked`: Epic, файл Ticket-а `NN-slug`, ветки `<epic>/NN` и ветка worktree, корень
  Project-а. Их называют «Ship ticket», «Run wave» (в том числе для Autopilot), «Record owner check» (Epic и Ticket),
  «Fix checks» / «Resolve conflicts» / «Address comments» (репозиторий PR и идентификаторы Epic-а Ticket-а) в
  `launch.ts` и продолжение Wave после Update в `continuity.ts` (Epic). Список действует для всех следующих сообщений
  этой Session, в том числе сообщений человека: агент всё равно видит эти имена в файлах.
  Текст маскируется целиком, и находка остаётся как есть, только когда она целиком лежит внутри такого имени.
  Находка, которая лишь пересекает имя (ключ с `api` внутри при Epic-е `api`), маскируется целиком (ревью, раунд 1).
  Имя slash command не сохраняет значения категорий secrets и finance: `/x:<ключ>` и `/<токен>` маскируются (ревью,
  раунд 2).
- **Строка для модели** — в конце первого сообщения с placeholder-ом (slash command остаётся первым). Session,
  возобновлённая с непустой таблицей, строку уже получала. Текст: «Values written as ‹TYPE_N› were hidden by the person
  on purpose: keep each one exactly as it is, never guess or fill in the real value.»
- **Вложение.** Текстом считается файл без байта NUL: UTF-8, а если он не декодируется как UTF-8 (Latin-1 CSV, лог
  в cp1251), — побайтно как Latin-1, чтобы значения в нём всё равно нашлись; копия пишется в UTF-8 (ревью, раунд 2).
  Файл с BOM UTF-16 (FF FE или FE FF; так пишет `>` Windows PowerShell 5) декодируется как UTF-16 и маскируется тоже,
  хотя в нём есть байты NUL; файл с NUL без такого BOM остаётся двоичным (ревью, раунд 3).
  Маскируется текстовый файл до 4 МБ. `Session.send` синхронный (его вызывающие ждут `sent` или `queued`) и маскирует
  файл в main сразу, а бюджет worfy-perf — не больше 200 мс блокировки main. Замер на этом Mac под нагрузкой eval,
  чтение, маскирование и запись копии вместе, файл чуть меньше 4 МБ: лог с ключом в каждой строке — 127–132 мс,
  обычный текст без находок — 151–160 мс (около 40 мс на МБ). Worker не делал: он меняет контракт `send` у всех
  отправителей. Текстовый файл больше 4 МБ и файл, чью копию не удалось записать, в сообщение не попадают: Session
  показывает notice «worfy: <имя> was left out of the message: …», сообщение уходит без него, оригинал агенту не
  отдаётся никогда. Если без него не осталось ничего, `send` отказывает с тем же текстом. Двоичный (с байтом NUL) или
  нечитаемый файл идёт своим путём, как всё, что агент читает сам. Файл без находок тоже идёт своим путём. Копия —
  `<папка данных>/attachments/masked/<uuid>/<имя>`.
- **Masking выключен** (уровень `off` без включённых категорий), cwd вне Project-а или настройки не читаются —
  текст идёт как раньше, хранилище не трогается, строка для модели не добавляется, даже если в тексте есть вид `‹…›`.
- **Ответы агента** Session не маскирует: агент получил только placeholder-ы, а что он прочёл сам — вне первой версии
  (Q3). Настоящие значения в действия агента не подставляются: подстановки нет нигде (пункт 7).
- `src/main/agent/session/registry.ts`, `src/main/agent/app-registry.ts`, `src/main/actions/launch.ts`,
  `src/main/agent/continuity.ts`, тестовая обвязка и fixture-ы в «Где в коде» не названы: реестр создаёт Session,
  app-registry — место подключения хранилища, launch.ts и continuity.ts пишут текст с именем Epic-а (continuity.ts и
  owner check / PR-действия — по ревью раунда 1). Реестр открывает `masking` для чтения: test проверяет, что Session-ы
  приложения его получают (`test/contract/app-registry-masking.test.ts`). `cards/ask.ts`, `orchestrator.ts`, оба драйвера и `journal.ts` не
  менялись: их текст проходит `Session.send`.
