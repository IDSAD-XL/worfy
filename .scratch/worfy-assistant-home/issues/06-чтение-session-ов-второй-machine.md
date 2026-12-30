# 06: Assistant читает Session-ы, workflow, PR и Run-ы второй Machine

Type: task
Status: done 2026-12-30T00:35Z
PR: #3657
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

- [x] Contract test: каждый из четырёх tools даёт на `home` тот же ответ, что на Machine Project-а, кроме закрытых значений и имени Machine; работает и при
      Read only.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · a995ef1475361d09795b57fa64abae62fdcabe18
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · 5384d47e77116233eba0f94ed73c1f756fa65727
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [x] Contract test: Session на Claude Code и Session на Codex.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · a995ef1475361d09795b57fa64abae62fdcabe18
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · 5384d47e77116233eba0f94ed73c1f756fa65727
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [x] Contract test: секрет в сообщении Session и имя из Own words приходят placeholder-ами; без настроек Masking — «Not shown here».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · a995ef1475361d09795b57fa64abae62fdcabe18
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · 5384d47e77116233eba0f94ed73c1f756fa65727
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [x] Contract test: инструкция внутри сообщения Session приходит только внутри блока чужого текста.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · a995ef1475361d09795b57fa64abae62fdcabe18
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · 5384d47e77116233eba0f94ed73c1f756fa65727
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [x] Contract test: нет связи, Off, Project `localOnly`, Session чужого Project-а, имя tool-а вне списка, третья Machine — отказ с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · a995ef1475361d09795b57fa64abae62fdcabe18
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-read.test.ts --repeats 9` exit 0 · mac - · 5384d47e77116233eba0f94ed73c1f756fa65727
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [x] `link-access.test.ts`: `assistantHome.read` — `read`, поимённо.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · a995ef1475361d09795b57fa64abae62fdcabe18
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · 5384d47e77116233eba0f94ed73c1f756fa65727
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0
- [ ] `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3655 · - - · 80aa4a7edd2486587c7559e0d42deea704508da0

## Итог

Assistant отвечает на вопрос о Session второй Machine по её последним сообщениям, на Claude Code и на Codex, и читает там workflow, нити PR и Run-ы
Autopilot-а. Хватает доступа Read only. То, что закрывает Masking той Machine, приходит placeholder-ами.

- Чтения четырёх tools вынесены из `app-server.ts` в `src/main/mcp/app-reads.ts`; по ним отвечают обе Machine, поэтому ответ один. Формы ответов —
  `src/shared/assistant/app-reads.ts`.
- Канал `assistantHome.read` — `src/shared/ipc/assistant-home-acts.ts`, handler — `src/main/ipc/assistant-home-acts.ts`, вопрос с `home` —
  `src/main/assistant/home/read-there.ts` (новый файл, файлы Ticket-а 05 не менялись).

**Решено по ходу**

- Ответ канала — либо ответ tool-а, либо причина отказа. Брошенную ошибку адаптер связи закрывал бы правилами всех Project-ов, и причина могла пропасть. Ошибку
  получает только тот, кто не Machine пары.
- На Project только для этой машины, на отсутствующий и на Session вне открытых Project-ов ответ один: по нему нельзя узнать, что такой Project есть.
- Доступ проверяется и до чтения, и после него: Session, закрытая за это время, не уходит.
- Подробности Run-а закрываются таблицами всех Session, которые называет его журнал. Закрываются и логины со ссылками. Имена Epic-ов и репозиториев, номера, id
  и время идут как есть: пункты пары уже передают их, и по ним делается следующий вопрос.
- `redactSecrets` работает и при Masking Off.
- Пока Assistant переезжает, чтение отклоняют обе стороны. Старый worfy на той стороне — «Update worfy on PC».
- `schedules_list` для Project-а второй Machine по-прежнему отказывает и говорит, что Schedule-ы читаются там.

**Поиск в qmd** («Assistant читает Session другой Machine пары, Masking для Linked machine»): `masking.md`, `link.md`, решения владельца от 2026-12-27 об общем
Assistant-е. Решения, которое меняло бы Ticket, нет.

**Разошлось с текстом Ticket-а**

- Исходного кода около 300 новых строк вместо 150: формы ответов обеих сторон, вторая проверка и причины отказов; ещё около 170 строк переехали из `app-server.ts`.
- Session, которой нет, теперь отвечает «No live Session … here», а не ошибкой registry; tool находит Session и по id у Vendor-а.

**Какой mutant что показал.** Всего 23, каждый красный. Test — `test/contract/assistant-home-read.test.ts`, для отметки канала ещё `link-access.test.ts`.

| Пункт | Mutant |
|---|---|
| 1 | источник без имени Machine; канал отмечен `write`; своя Session не проверяется первой; приложение не передаёт `read` |
| 2 | читается только первый Vendor |
| 3 | текст не закрыт; данные журнала не закрыты; Session и Run закрыты без таблицы Session; логин как есть; token при Masking Off как есть |
| 4 | причина отказа с той стороны стоит словами worfy |
| 5 | нет проверки `localOnly`; Session без Project-а отнесена к первому; не спрошены Machine пары, переезд (там, здесь для Project-а, здесь для Session, в приложении), «включён и работает там», доступ Off и offline; нет второй проверки; в список добавлен `schedules_list` |

**Проверено**: изменённые test-ы с `--repeats 9`, 192 файла с test-ами, которые называют изменённые файлы, test-ы модулей `assistant-home-*` и `worfy-app`,
проверки всего репозитория, типы всех четырёх проектов, eslint по изменённым файлам — exit 0.

**Не проверено**

- Две настоящие машины и Windows. В test-е связь — настоящий адаптер каналов в одном процессе; workflow, inbox и журнал подставлены.
- Полный `pnpm lint`, `pnpm test` и gate fast: их выполняет CI. Не запускались и названные по изменённым файлам test-ы `harness-*`, `eval-*`, `e3-*` и те, что могут
  открыть настоящий Claude Code или Codex.
- `test/contract/assistant-session-claude.test.ts` был запущен один раз по ошибке: он открывает настоящий Claude Code (с временной папкой и подставным API, без модели).

### После review (PR #3655, круг 1)

- **Session под временным id** (`pending-…`) закрывается по своей таблице, как в `textForLinked`: и в `session_tail_read`, и в журнале, который называет только этот
  id. По правилам Project-а идёт лишь временный id, которого нет ни у одной живой Session.
- **Прежний id живой Session** снова находит её, здесь и на второй Machine: `sessionUnder` в `src/main/agent/client-events.ts`. `SessionRegistry.find` не менялся: по
  нему запуск решает, занята ли Session.
- **Две Session в одном ответе.** У двух значений два имени, у одного — одно во всём ответе, и в разных Run-ах тоже. Таблицы Session складываются на время ответа в одну
  (`PlaceholderTable.join`, `textsOfSeveral`). Дешевле не вышло: если закрывать текст таблицами по очереди, у каждой свой `SECRET_1`, а placeholder, который уже стоял в
  тексте, получил бы чужое имя. Поэтому он переименовывается по той Session, которую событие называет, а без неё — по названной перед ним. Цена: имена второй и
  следующих Session в журнале могут не совпасть с их чатом. Ответ с одной Session работает как раньше.
- **Доступ** спрашивается и после чтения; Off — отказ с причиной.
- **Очередь.** Чтение идёт одно, ждут не больше четырёх, следующему — «try again in a moment». Чтение, которое не кончается, отдаёт очередь через 30 секунд: дольше home
  ответа не ждёт. Перед своей очередью каждое проверяется заново.
- **Описания** четырёх tools: вместо предложения из 200 знаков — «of this Machine or of one that shares you». Части инструкции, которая есть только при паре, нет.

Mutant-ы, каждый красный (`test/contract/assistant-home-read.test.ts`): временный id отбрасывается; берётся таблица одной первой Session; placeholder в тексте не
переименован; таблицы складываются заново для каждого события; прежний id не находится там; прежний id не находится здесь; доступ после чтения не спрашивается; в приложении
доступ всегда есть; нет очереди; нет предела; чтение без конца держит очередь.

Проверено: изменённые test-ы с `--repeats 9`, типы всех четырёх проектов, eslint по изменённым файлам — exit 0. Из 303 файлов с test-ами рядом с изменёнными модулями
300 — exit 0. В `profile-move`, `results-list` и `workflow-reader` красными были test-ы, которые ждут события файловой системы. Одни, без остальных, первые два зелёные, а
`workflow-reader` дал exit 1, 1, 1, 0, и набор красных test-ов менялся. `fseventsd` на этом Mac занимал тогда 108 % ядра; код слежения за файлами Ticket не менял. На main эти test-ы
для сравнения не запускались.
