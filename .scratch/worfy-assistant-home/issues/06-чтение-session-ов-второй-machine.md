# 06: Assistant читает Session-ы, workflow, PR и Run-ы второй Machine

Type: task
Status: open
Blocked by: 04
Source: [spec.md](../spec.md), «Действия на второй Machine»; «Masking и учётные записи»; «Wave-ы», Wave 4

Кто: агент. Глубина review — `medium` (только чтение, но тексты Session-ов уходят на другую Machine). Номера строк — по main `b794937de`.

## Что получает человек

Он спрашивает в чате «почему стоит эта Session на Mac», а Assistant работает на PC. Ответ опирается на последние сообщения этой Session, а не только на
заголовок пункта. Два отдельных Assistant-а это умели, каждый на своей Machine; без этого Ticket-а общий умел бы меньше.

## Что строить

### 1. Канал

`assistantHome.read`, `project` `read`, вход `{ tool, args }`, ответ — то, что вернула бы та же функция на Machine Project-а. `tool` — закрытый список:

| Tool | Сегодня | Что читает на Machine Project-а |
|---|---|---|
| `workflow_read` | `src/main/mcp/app-server.ts:633` | `deps.workflow` |
| `pr_threads_read` | `:654` | `deps.prInbox` |
| `session_tail_read` | `:672` | `deps.sessionTail` (`:1028`) |
| `autopilot_runs_read` | `:677` | `deps.autopilotRuns` |

- `args` проверяются схемой этого tool-а (`src/shared/assistant/app-tools.ts`), ответ — схемой канала.
- Звонит только Machine пары (функция Ticket-а 02). Project `localOnly` и Session вне открытых ей Project-ов — отказ.
- Почему не готовые каналы окна: `workflow.open` подписывает вызвавшего, `runs.open` даёт другую форму, а `claudeHome.transcript` требует путь Project-а и id
  Session у Vendor-а и не читает Codex.

### 2. На стороне `home`

- `readableProject` (`:435`) в паре пропускает Project второй Machine; для третьей Machine отказ прежний.
- `session_tail_read` не получает Project, только id Session. Чья она, видно по пункту или по ответу второй Machine; своя проверяется первой.
- Нет связи или доступ Off — ошибка tool-а с причиной и именем Machine. Пустого ответа вместо ошибки нет.

### 3. Тексты

- Закрывает Machine Project-а до отправки: `linkedAnswer` с таблицей Session, для остального — с правилами Project-а (`src/main/agent/client-events.ts:175`).
  Настройки не читаются — «Not shown here» вместо текста.
- На `home` текст стоит в том же блоке чужого текста (`outsideText`), что и свой, и источник называет Machine.
- Описания tools (`src/shared/assistant/app-tools.ts`) говорят, что Project второй Machine пары тоже читается.

## Размер

Около 150 строк исходного кода: канал и handler 80, `worfy-app` 50, описания 20.

## Чего здесь нет

- Записи. Schedules второй Machine (`schedules_list`). Новых tools.
- Summary о Session-ах второй Machine.

## Где в коде

- `src/shared/ipc/assistant-home-acts.ts`, `src/main/ipc/assistant-home-acts.ts`
- `src/main/mcp/app-server.ts`, `src/shared/assistant/app-tools.ts`
- `test/unit/link-access.test.ts`, `test/contract/assistant-two-machines.test.ts`
- Ticket 05 той же Wave правит `src/main/assistant/home/`, `window/` и Settings: их не трогай.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Папки Project-ов — из `mkdtemp`, `platform` не подменяется; test ждёт
состояние, а не время.

- [ ] Contract test: каждый из четырёх tools даёт на `home` тот же ответ, что на Machine Project-а, кроме закрытых значений и имени Machine; работает и при
      Read only.
- [ ] Contract test: Session на Claude Code и Session на Codex.
- [ ] Contract test: секрет в сообщении Session и имя из Own words приходят placeholder-ами; без настроек Masking — «Not shown here».
- [ ] Contract test: инструкция внутри сообщения Session приходит только внутри блока чужого текста.
- [ ] Contract test: нет связи, Off, Project `localOnly`, Session чужого Project-а, имя tool-а вне списка, третья Machine — отказ с причиной.
- [ ] `link-access.test.ts`: `assistantHome.read` — `read`, поимённо.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
