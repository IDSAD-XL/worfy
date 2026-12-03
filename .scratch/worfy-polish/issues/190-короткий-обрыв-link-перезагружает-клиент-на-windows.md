# 190 — Короткий обрыв Link перезагружает клиент на Windows

Type: bug
Status: done 2026-12-03T01:03Z
PR: #2546
Branch: worfy-polish/190
Blocked by: None — can start immediately
Source: сообщение владельца 2026-12-01: «раз в пару минут перезагружается клиент на винде, с которого я законнекчен к
маку, как будто соединение теряется». Решение владельца 2026-12-01 (Q5, «1-5 ок»): завести ticket. Разбор
оркестратора 2026-12-01: лог Link Stable на Mac, данные только читались.

Кто: агент. Глубина review — `medium`.

## Что происходит

- В логе Link на Mac (`<данные worfy>/link/link.log`) Windows-машина отключается и подключается снова через 20–100 мс:
  «Machine … is disconnected» и сразу «… is connected». До 2026-12-01 — 1–4 раза в сутки; 2026-12-01 в 05:xx UTC —
  19 раз за час. В это время Mac был под нагрузкой: Docker VM брал около 620 % CPU (сборка образов задач пилота),
  load average около 14, шли большие скачивания образов.
- Heartbeat соединения: `src/main/link/connection.ts:9-10` — ping каждые `PING_INTERVAL_MS` = 15 s; соединение без
  pong к следующему ping разрывается (`:2-3`). Под нагрузкой ответ может опоздать — гипотеза, не проверена.
- Лог пишет только факт разрыва (`src/main/link/service.ts:1285`), без причины: пропущенный pong, закрытие с той стороны,
  ошибка сокета.
- На Windows клиент при каждом таком обрыве перезагружается: окно теряет состояние. Что именно делает клиент на
  `disconnected` → `connected` — неизвестно; это первый шаг работы.

## Что строить

1. **Сначала диагноз на test-е, без двух машин.** Найти, какой код на стороне клиента перезагружает окно или вид при
   переподключении Link, и воспроизвести это в contract test-е с двумя сервисами Link в одном процессе (обрыв и
   переподключение за десятки мс). Вывод — в «Итог».
2. **Короткий обрыв не перезагружает клиент.** Обрыв, после которого соединение вернулось быстрее порога (например,
   10 s; выбор и причина — в «Итог»), не сбрасывает состояние окна и вида: клиент тихо продолжает с новым соединением.
   Длинный обрыв ведёт себя как сейчас.
3. **Причина разрыва в логе.** Строка `disconnected` называет причину: пропущенный pong (сколько ждали), закрытие с той
   стороны (код), ошибка сокета. Без адресов и имён машин сверх того, что лог пишет сейчас.
4. Heartbeat не ослаблять ради теста: если порог pong надо менять, это отдельное решение с причиной в «Итог».

## Где в коде

- `src/main/link/connection.ts` — heartbeat, закрытие соединения.
- `src/main/link/service.ts` — события `connected`/`disconnected`, лог (`:1285`).
- `src/main/link/client.ts` — переподключение.
- Код клиента, который реагирует на переподключение (найти на шаге 1; кандидаты: `grep -rn "disconnected" src/renderer
  src/main/link`).
- Test-ы: `test/contract/link-connections.test.ts` и новые случаи рядом.
- `docs/features/link.md` и его русская версия — если поведение при обрыве описано там.

## Готово, когда

- [ ] Вывод шага 1 (что перезагружает клиент при переподключении) — в «Итог».
  - evidence: review pass · PR #2546 · - - · 3843531ed8b3b65eb387ac31779368518f4c03cb
- [ ] Сначала красный test: обрыв и переподключение за < 1 s — клиент сбрасывает состояние; после правки — нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · c5e6b487097645f1a07a162d5d2386cc421c24f7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · 8ed0911e29cbe39422001c7527b4651094abcccd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · beb7123c6e5b8c6ff918d14e577d2115f3eb276a
  - evidence: review pass · PR #2546 · - - · 3843531ed8b3b65eb387ac31779368518f4c03cb
- [ ] Test: обрыв дольше порога — поведение как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · c5e6b487097645f1a07a162d5d2386cc421c24f7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · 8ed0911e29cbe39422001c7527b4651094abcccd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · beb7123c6e5b8c6ff918d14e577d2115f3eb276a
  - evidence: review pass · PR #2546 · - - · 3843531ed8b3b65eb387ac31779368518f4c03cb
- [ ] Строка разрыва в логе называет причину; test на это.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · c5e6b487097645f1a07a162d5d2386cc421c24f7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · 8ed0911e29cbe39422001c7527b4651094abcccd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` exit 0 · mac - · beb7123c6e5b8c6ff918d14e577d2115f3eb276a
  - evidence: review pass · PR #2546 · - - · 3843531ed8b3b65eb387ac31779368518f4c03cb
- [ ] (вручную) Сделай: на ПК подключись к Mac через Link и дай Mac нагрузку (или выключи Wi-Fi на 2–3 s) →
      Должно быть: окно на ПК не перезагружается, в логе Mac у разрыва есть причина.
  - needs: windows stable
- [ ] Все unit- и contract-test-ы модуля link зелёные — exit code в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` with the 72 unit and contract files of the link module exit 0 · mac - · c5e6b487097645f1a07a162d5d2386cc421c24f7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` with the 53 unit and contract files of the link module exit 0 · mac - · 8ed0911e29cbe39422001c7527b4651094abcccd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` with the 53 unit and contract files of the link module exit 0 · mac - · beb7123c6e5b8c6ff918d14e577d2115f3eb276a
  - evidence: review pass · PR #2546 · - - · 3843531ed8b3b65eb387ac31779368518f4c03cb
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46999968366/job/143897266893 · ci - · 3843531ed8b3b65eb387ac31779368518f4c03cb

## Итог

**Диагноз (шаг 1).** Клиент перезагружает само окно: `acceptLinkedState` (`src/renderer/projects/useProjects.ts:202`) при новой
epoch показанной Machine вызывает `navigation.reload()`. Epoch меняет `RemoteCalls` (`src/main/link/remote-calls.ts`) при каждом
новом соединении, даже через миллисекунды. Это было не лишним: подписки окна живут на той Machine в клиенте соединения
(`LinkPeer`, `src/main/link/ipc-adapter.ts`), а он уничтожался вместе с соединением. Оставить epoch на месте и больше ничего не
менять значило бы окно без подписок и с пропущенными событиями. Воспроизведено двумя сервисами Link в одном процессе
(`test/contract/link-short-drop.test.ts`): до правки 19 test-ов из 28 красные.

**Короткий обрыв.** Клиенты оборвавшегося соединения живут ещё 10 s (`CONTINUE_WITHIN_MS`). События клиента нумеруются, последние
4 MiB их кадров хранятся (`src/main/link/event-stream.ts`): то, что было в пути, с соединением пропадает. По следующему
соединению сторона с окнами просит продолжить после последнего полученного события (`link.continue`; отвечает сам сервис, это не
канал IPC). Ответ «да» — клиент переезжает на новое соединение, пропущенное приходит один раз и по порядку, epoch прежняя.
«Нет» (поздно, хранится не всё, другой процесс, сменился уровень доступа) — новая epoch и reload, как раньше. Так же спрашивают,
когда вызовы забирает второе, уже открытое соединение, и когда другая сторона обрыва ещё не заметила. Обрыв, оставивший без ответа
хотя бы одну запись, не спрашивает: новая epoch и reload, как до правки; вызовы в нём сразу отвечают `is unreachable`. Unlink и остановка
уничтожают ждущих клиентов сразу; доступ проверяется прежним кодом.

**Причина в логе.** `… is disconnected: <причина>`: `no answer to a ping for 15.0 s`, `closed by the other side[ without a close
frame], code <n>`, `socket error <код>, code <n>`, `closed by this Machine, code <n>`, `cut by this Machine`. От ошибки сокета
берётся только код, не текст: в тексте бывает адрес. Heartbeat не тронут: 15 s, соединение без pong рвётся к следующему ping.

**Выборы там, где Ticket молчит.**
- Порог 10 s, на обеих сторонах. Первый dial идёт через 1 s, второй ещё через 2 s, под нагрузкой шаг dial-а длится секунды; с
  другой стороны, ушедшая Machine не должна долго держать открытыми Terminal и watcher-ы. Каждая сторона считает от своего
  момента, когда заметила обрыв.
- Протокол версии 3 остался. Новое — необязательное поле `stream` в `hello`, необязательные `s` и `n` в событии; старая сборка
  их отбрасывает. Вопрос `link.continue` идёт только тому, кто назвал `stream`. Старая сборка на любой стороне — всё как раньше.
- Пока связи нет, вызов ждёт до 10 s, а не отвечает `is unreachable` сразу; ждущие записи выполняются в своём порядке. Вызов окна,
  которое за это время закрылось или загрузило другую страницу, не выполняется. Чтение (`read`) без ответа спрашивается ещё раз,
  один раз. Запись без ответа не повторяется (могла выполниться) и ведёт к новой epoch; запись, ответ на которую опоздал дольше
  своего времени, считается такой же.
- Строка «… is unreachable» над Canvas на время обрыва по-прежнему видна: `online` говорит правду. Окно не перезагружается.
- Пропущенное больше 4 MiB (например, открытый Browser) — reload, как раньше.
- Вне списка «Где в коде» изменены `src/main/link/messages.ts` (поля), `src/main/link/remote-calls.ts` (тот код клиента, который
  надо было найти), новый `src/main/link/event-stream.ts`, `src/main/ipc/linked.ts` (ушло ли окно, сделавшее вызов) и комментарий в `src/shared/ipc/linked.ts`. `src/main/link/client.ts` и renderer не менялись.
- Test «when it closes the other takes over with a new epoch» (`test/contract/remote-calls.test.ts`) теперь ждёт прежних клиента и epoch.

**Чего это не лечит.** Почему соединение рвётся под нагрузкой, скажет новая строка лога. Гипотеза с опоздавшим pong не проверена.
Если Mac не отвечает так долго, что обрыв на клиенте длится больше 10 s, окно перезагрузится, как раньше.

**Доработка после review, раунд 1.**
- Срок обрыва кончает только timer, часы Machine в нём не участвуют; ждущий вызов будят кадр, закрытие или timer, цикла без event
  loop нет. Между выбором соединения и вызовом ничего не ждёт. Паузы heartbeat в логе тоже меряет `performance.now()`.
- Правило записи без ответа (выше) и окно, которого уже нет. Amendment в ADR-0053 от 2026-12-03.
- Номер последнего события берётся на новой epoch из самого соединения, а не из ответа «нет»: старые broadcast-ы не приходят дважды
  и там, где вопроса не было; протокол для этого не менялся.
- Старое соединение, которое на этой стороне ещё открыто, закрывается с handshake, а не рвётся: иначе терялся бы код «Change address…»
  для журнала.

**Доработка после review, раунд 2.** Простаивающий Canvas каждые 20 s шлёт запись `browser.screen`, и она была в пути почти в каждом
обрыве по пропущенному pong. Записи из короткого списка `RENEWED_WRITES` (`src/main/link/remote-calls.ts`) потерянными не считаются:
ответ `is unreachable`, Link их не повторяет, epoch остаётся. Записи, которые окно шлёт само, без действия человека:
- `browser.screen` — в списке. Canvas Linked machine шлёт её каждые 20 s (`BrowserLayer.tsx`), отчёт без повтора живёт 60 s.
- `browser.frames.watch` — в списке. То же для кадров Browser (`browser/frames.ts`).
- Подписки и их продление (`claudeHome.watchLive`, `checks.watch`, `docs.open`, …), опросы Codex, лимитов, checks, PR, черновиков,
  Subagent-ов, `assistant.waiting` из main — это чтения, они и раньше не считались.
- `terminal.input` с ответом xterm.js программе (`reply`) — нет: потерянный ответ никто не повторит, программа в Terminal его ждёт.
- `terminal.resize`, `terminal.open` — нет: один раз при смене размера и при показе Node, окно не повторяет.
- `browser.lives.list`, `browser.picture` — нет: по смыслу чтения, но помечены записью; окно спрашивает один раз, и без ответа кадр
  останется пустым до следующего события.
- `layout.apply` от `SessionNodes`, `sources/epics.ts`, `arrangement-record.ts`, `touch` при открытии Session — нет: остаётся в Layout.
- `orchestrator.open`, `projects.hold` — нет: один раз при показе Project-а, от них зависит, что там открыто.
- `stories.markRead`, `prInbox.markSeen` — нет: один раз при показе, остаётся на диске.
- `cardApi.dataSet` — нет: когда её шлёт Card, решает её скрипт; данные остаются.

Закрывающие вызовы (`RULE_OF_CLOSE`, `projects.hold` с `null`) выполняются и после закрытия окна: больше их никто не пошлёт.

**Проверено.** Test-ы модуля link и всё, что его импортирует: 53 файла (1208 test-ов, 1 skipped) — exit 0; в
`test/contract/link-short-drop.test.ts` 58 test-ов. `pnpm typecheck`, `pnpm lint` — exit 0. Мутанты: раунд 2 — 12, все красные; раунд 1 — 28, красные 27, среди них все названные в review; один
равносилен исходному коду (запись, потерянная вместе с соединением, вычитается уже после того, как обрыв оценён); раунд 0 — 17,
красные. Один новый test раунда 2 сначала был нестабилен: проверял ответ раньше, чем сокет сказал `close`; теперь все обрывы
в test-ах ждут `close`. Gate fast не запускался (по брифу), e2e и Windows — в CI.
