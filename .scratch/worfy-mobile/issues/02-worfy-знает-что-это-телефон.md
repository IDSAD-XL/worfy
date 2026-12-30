# 02: worfy знает, что связан телефон

Type: task
Status: done 2026-12-30T21:57Z
PR: #3700
Blocked by: None — can start immediately
Source: [spec.md](../spec.md), «Что добавить в worfy», пункты 1, 2, 3, 4 и 7; «Ticket-ы по порядку»

Кто: агент. Глубина review — `high` (связь двух Machine и права). Номера строк — в spec, места искать по словам.

## Что получает человек

В Settings → Machines стоит iPhone со своими словами. worfy не звонит ему каждые 30 секунд, не пишет «Could not ask <телефон>…» при старте Autopilot, не ждёт его после запуска и не предлагает его домом для Assistant-а. Телефон, связанный один раз, знает оба адреса компьютера: дома и через Tailscale.

## Что строить

1. Платформа `ios` в HELLO: отдельный список платформ связи. Список платформ проверки в Acceptance остаётся прежним. Платформа хранится в записи Linked machine и читается без связи; запись без неё — компьютер. Проба телефона сегодня шлёт порт 9: такой телефон с платформой `ios` тоже телефон.
2. Одна функция «связанные компьютеры» рядом с `linkedMachines()`. Каждый вызов `linkedMachines()` проверен, в «Итог» — таблица: место, компьютеры или все, почему. Телефону не звонят, его не спрашивают о Run-ах, не ждут при старте, не предлагают вторым домом Assistant-а, не ждут от него «что ждёт».
3. Связать телефон без порта можно. Обычный компьютер — как раньше.
4. Тексты про «оба компьютера» и «оба worfy» для телефона свои: место в spec, пункт 2. В Machines — «iPhone» и когда был на связи.
5. Список адресов компьютера (локальный, Tailscale) в `hello` — только телефону с платформой `ios`. В log адреса не пишутся.
6. Имя Session-а в Ask даёт main: сейчас заголовок такого Ask — id. Окно показывает то же имя, что раньше.
7. Папка `mobile/` не выглядит как новый Update: `src/main/update/check.ts:17`, рядом с `insights-server/`. То же в `scripts/ci-scope.mjs`, если код приложения запускал бы лишние job-ы.
8. ADR «Телефон как Linked machine» (следующий свободный номер, 0133): Machine бывает и телефоном, что он может и чего нет; что из ADR-0052, ADR-0054 и ADR-0070 остаётся в силе и что меняется. Таблица «страница или приложение» — из spec.

Телефон со старым worfy и компьютер со старым worfy продолжают работать: незнакомое поле не ломает HELLO.

## Чего здесь нет

Assistant на телефоне (07), push (09, 10), сон компьютера (13), само приложение.

## Где в коде

- `src/main/link/` (messages, service, connections, autopilot-runs, first-connection, health), `src/main/ipc/link.ts`, `src/shared/ipc/link.ts`
- `src/main/asks/sources.ts`, `src/main/assistant/home/move-app.ts`, `src/main/assistant/window/app.ts`, `src/main/autopilot/run.ts`
- `src/renderer/settings/MachinesSection.tsx`, `src/renderer/machines/LinkMachineDialog.tsx`
- `docs/features/link.md` и русская страница, `docs/adr/`

## Готово, когда

- [ ] Contract test на настоящем Link-е (`test/contract/link-bench.ts`): телефон связан, назвался `ios`, ушёл и вернулся; компьютер ему не звонил; адреса получил только он.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts` exit 0 · mac - · aa9adcd32a9ca5f9e285062230b499cffcecbd9f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts` exit 0 · mac - · e8f65a014e07c852a370f24b6d159587cce17cd2
  - evidence: review pass · PR #3695 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] Unit test-ы: Autopilot, старт worfy, выбор дома Assistant-а и «что ждёт» телефон не трогают, а компьютер — как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts test/contract/link-phone-app.test.ts test/unit/link-first-connection.test.ts` exit 0 · mac - · f473e99ff41bd5d570de40afda8049dd583e1258
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts test/contract/link-phone-app.test.ts test/unit/link-first-connection.test.ts` exit 0 · mac - · e8f65a014e07c852a370f24b6d159587cce17cd2
  - evidence: review pass · PR #3695 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] Старая сторона с новой в обе стороны: HELLO без новых полей и с незнакомыми.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts` exit 0 · mac - · aa9adcd32a9ca5f9e285062230b499cffcecbd9f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts` exit 0 · mac - · e8f65a014e07c852a370f24b6d159587cce17cd2
  - evidence: review pass · PR #3695 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] Картинки Machines и окна связи с телефоном в обеих темах просмотрены.
  - evidence: screenshot pass · `../evidence/02-machines-light.png` · mac dev · aa9adcd32a9ca5f9e285062230b499cffcecbd9f · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/02-link-a-machine-dark.png` · mac dev · aa9adcd32a9ca5f9e285062230b499cffcecbd9f · scrub: 2026-12-30
  - evidence: review pass · PR #3695 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3695 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090

## Итог

- **До кода.** Один запрос qmd: `docs/features/link.md` (незнакомая платформа отбрасывается), ADR-0060, worfy-link 02 и 36, один Assistant на две машины. Решения о телефоне раньше не было.
- **Что меняется для человека.** iPhone стоит в Machines со своим значком и строкой «iPhone, last connected 5 min ago», у него один Remove. worfy ему не звонит, не спрашивает о Run-ах, не ждёт при старте, не предлагает домом Assistant-а. Связывают его с iPhone, порт не нужен. Связанный дома, он знает и адрес через Tailscale.
- **Платформа** `ios` — в `hello` и при связывании, хранится в `link/linked.json` рядом с `lastSeen` (последний ответ телефона, а не минута, когда worfy заметил обрыв). Нет её или она незнакома — запись не меняется, без платформы это компьютер. Список Acceptance прежний. Ни одно право от платформы не зависит.
- **Телефон без порта** хранится с портом 9 (`PORT_OF_NONE`): запись с пустым портом сборка до этой не прочла бы и после отката Update отложила бы весь список.
- **Адреса** идут в `hello` только Machine с платформой `ios`, по её проверенному соединению, и снова после смены сети. Адрес Tailscale отдаётся и при выключенном «Link through Tailscale»: пускать по нему решает сервер. Адреса Tailscale стоят первыми, иначе предел в 50 адресов мог бы их отрезать. В log их нет, это держит test.
- **Заголовок Session-а в Ask** даёт main: это заголовок Node на Canvas — своё имя Node, иначе заголовок из истории (Claude Code — `claude-home/registry.ts`, Codex — список Session-ов приложения). Историю список Ask-ов не ждёт: пока заголовок не прочитан, стоит «Session <начало id>». На другую Machine он уходит через Masking целиком, потом обрезается до 200 символов; если его раньше обрезал список и сохранил Layout, последнее, неполное слово убирается до Masking. Читается только у Session-а, который чего-то ждёт, и только пока список кто-то слушает.
- **`mobile/`** не даёт Update.

### Все, кто читает `linkedMachines()`

«Компьютеры» — это `linkedComputers()`.

| Место | Кто | Почему |
|---|---|---|
| `src/main/link/connections.ts`: start, reconnect, `anyUnavailable`, `isDialled` | компьютеры | телефону не звонят, и Bonjour не ищет его вечно |
| `src/main/link/connections.ts`: имя и запись внутри dial (2 места) | все | поиск по id, а dial бывает только к компьютеру |
| `src/main/link/autopilot-runs.ts` | компьютеры | Autopilot на телефоне не работает |
| `src/main/link/first-connection.ts`: ожидание и `anyLinked` | компьютеры | при старте телефон не ждут |
| `src/main/assistant/home/move-app.ts` | компьютеры | Assistant на телефоне не живёт |
| `src/main/assistant/window/app.ts` (им же пользуется `src/main/mcp/app-server.ts`) | компьютеры | на телефоне ничего не ждёт |
| `src/main/assistant/calls/app.ts` | компьютеры | телефон не отвечает на вызовы |
| `src/main/ipc/autopilot.ts`, имя этой Machine у Run-а | компьютеры | рядом с одним телефоном имя ничего не говорит |
| `src/main/ipc/link.ts`, `dialledOnly` (`link.reconnect`, `link.setAddress`) | компьютеры | отказ словами: iPhone подключается сам |
| `src/main/ipc/link.ts`, `buildState` | все | это список Machines |
| `src/main/assistant/home/app.ts`, `serve-app.ts`, `joined-app.ts` | все | имя второй машины по её id |
| `src/main/assistant/home/agreement.ts` | все | сообщение уходит только по записи о паре, телефона в ней не бывает |
| `src/main/insights/index.ts` | все | имя и адрес телефона тоже надо скрывать |
| `src/main/link/remote-calls.ts` (4 места) | все | телефон должен узнать свой уровень доступа; остальное — поиск по id |
| `src/main/link/sleep-notice.ts` (2 места) | все | телефон узнаёт, что компьютер засыпает |
| `src/main/link/notes.ts` (3 места) | все | то же правило доступа; получатель — по имени в `Waits:` |
| `src/main/link/keep-awake.ts` | все | как сегодня; решит Ticket 13 |
| `src/main/link/file-chunks.ts` (картинки, Card, prototype) | все | поиск по id |
| `src/main/ipc/schedules.ts` | все | имя по id |
| окно: группы Projects, «Add project», Reconnect в Command palette, строка пары в Settings → Assistant | компьютеры | у телефона нет Project-ов, ему не звонят, Assistant на нём не живёт |
| окно: поиск имени и состояния по id | все | поиск, а не выбор |

### Что не чинилось или оказалось не так

- **Строки ADR в индексе нет**: индекса в `docs/adr/` не существует, ADR-0132 тоже добавил только свой файл. На 0133 ссылается `docs/features/link.md`.
- **`scripts/ci-scope.mjs` не менялся**: правка только в `mobile/` и сегодня не запускает job-ы macOS, e2e и сборки. `scripts/affected-tests.mjs` на файл из `mobile/` прогонит весь набор на Linux, а `scripts/check-cyrillic.mjs` папку не читает; место test-ов и CI приложения решает Ticket 01.
- **Подсказки «обновите оба компьютера» и «свяжите заново»** своих слов для телефона не получили: они появляются только после dial, а телефону не звонят. То же со строкой Bonjour «Already linked».
- **Порт worfy может смениться при запуске**, когда прежний занят. Телефон, которого в это время не было, нового порта не узнает, а worfy ему не звонит: он останется Offline, пока человек не введёт на нём новый адрес. Стоит в известных ограничениях `docs/features/link.md`.

### Доработка после review, раунд 1

- **Заголовок Ask-а Session-а, которую ведёт worfy.** Было: «Session <начало id>» и в окне, и на телефоне, потому что такой Node имени не хранит. Стало: тот же заголовок, что у Node на Canvas. Новый файл — `src/main/asks/session-titles.ts`; чтение идёт рядом со сборкой списка, не чаще раза в 10 с (Codex — 30 с), и список приходит заново только с новым заголовком. Ошибка чтения оставляет прежний.
- **Обрезанное последнее слово** убирается только у заголовка; вопрос в 199–200 символов доходит весь, и без пробелов тоже. Заголовок из истории без пробелов обрезается, но не пропадает.
- **`lastSeen`** — время последнего ответа телефона. В файл оно пишется, как и раньше, один раз, в конце связи.
- **Слушатель `hello` в `connections.ts` убран**: тот же случай закрывает проверка `isDialled` перед каждым звонком.
- **Слова.** Machine в `CONTEXT.md`, concepts и link — компьютер с worfy или iPhone с приложением; «With a Linked machine…» в шести местах говорит о компьютере; Masking называет заголовок в Ask.

### Проверено

- **Картинки.** Machines, Settings → Machines, «Link a machine» до и после связи и Remove отрисованы временным test-ом с настоящими стилями, сняты в headless Chrome в обеих темах и просмотрены. По ним исправлено одно: после связи окно больше не говорит про «код ниже».
- **Test-ы ловят правила.** Восемь правил сломаны по очереди, каждый раз красный: список компьютеров, адреса только телефону, повтор адресов после смены сети, порт у компьютера, `hello` без платформы, Masking имени, отказ `link.reconnect`, `mobile/` в Update. На `hello` без платформы test-а не было, он добавлен.
- **Раунд 1.** Сначала красные, потом зелёные: заголовки на настоящих `NodeSessions` для Claude Code и Codex (`test/contract/asks-session-titles.test.ts`), обрезка, `lastSeen`, порядок адресов. Ещё три правила сломаны по очереди, каждый раз красный: повторное чтение заголовка, самое позднее время из двух соединений, `isDialled` перед звонком.
- **Не проверено.** Окно Electron, e2e, Windows, настоящий iPhone, весь `pnpm test` и gate fast (весь набор test-ов на этом Mac агентам запрещён); их держит `ci-ok`.
- **Кому это нужно дальше.** Ticket 07 и Ticket 13 стоят на `linkedComputers()` и платформе в записи.
