# 411 — Автоархив не убирает Codex Session, которая работала недавно

Type: task
Status: done 2026-12-24T23:29Z
PR: #3415
Branch: worfy-polish/411
Blocked by: None — can start immediately
Source: scan архива (2026-12-24), красный test

Кто: агент. Глубина review — `medium`.

## Что происходит

Автоархив убирает с Canvas Session, в которой давно ничего не писали. Для Claude Code он знает время последней записи, для Codex — нет: `src/main/index.ts:465` отдаёт ему историю только Claude Code, и простой Codex считается от `touchedAt` Node-а (`src/main/layout/archive.ts:180`).

- **Терминал.** Codex работает больше суток, его Node исчезает с toast-ом «Archived N finished sessions». Сам он не вернётся: возврат идёт по живым Session-ам Claude Code и тем, что запустил worfy.
- **worfy.** Codex Session открыта позавчера, работала до сегодня, worfy перезапустили: Node уходит в архив при старте.

Данные целы, Restore работает. ADR-0076 считает простой от последней записи; исключения для Codex в нём нет.

Красный test: `scans/storage/codex-archive.test.ts.txt` в папке Orchestrator-а.

## Что делаем

- Архив считает простой Codex Session от её последней записи, как у Claude Code: и по расписанию, и при старте, и по «Archive finished sessions now».
- Codex не ответил или его история не прочиталась — его Node-ы в этом прогоне не трогаются, старт worfy из-за этого не ждёт.
- Проверь несколько Vendor account-ов: Session может лежать в другой папке Codex.
- Проверь возврат Node-а работающей Codex Session из терминала: если его легко сделать таким же, как у Claude Code, сделай; если нет, напиши почему.

## Готово, когда

- [x] Test-ы на терминал, worfy, ручной архив и молчащий Codex, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/layout-archive.test.ts test/contract/codex-thread-times.test.ts test/contract/codex-sessions-on-canvas.test.ts test/contract/archive-ticks.test.ts` exit 0 · mac - · 6e9c1d4e94f54b5dfc9b1204b9be79c4bf4e950d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/main-archive-wiring.test.ts` exit 0 · mac - · 6e9c1d4e94f54b5dfc9b1204b9be79c4bf4e950d
- [x] Прежние test-ы архива зелёные, mutant-ы красные. Страница docs/features говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs layout-archive archive-ticks archive-rule main-archive-wiring codex claude-home limits` exit 0 · mac - · 6e9c1d4e94f54b5dfc9b1204b9be79c4bf4e950d
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3409 · - - · a313efc1c7dc413e8049f4417165126ff1740670

## Где в коде

- `src/main/layout/archive.ts`
- `src/main/index.ts`

## Итог

- **Простой считается от последнего изменения thread-а Codex.** `codexThreadTimes` (`src/main/vendors/codex/thread-times.ts`) спрашивает у Codex список
  thread-ов, `AutoArchiver` берёт из него время так же, как `lastAt` транскрипта Claude Code. Одно чтение служит всем трём путям: расписанию, первому чтению
  Layout при старте и «Archive finished sessions now». Час правила «Ticket done» считается от того же времени.
- **Несколько Vendor account-ов.** Спрашивается каждая папка Codex на Machine, своим коротким `codex app-server`. Общий список Canvas (`appCodexSessions`)
  для этого не годился: он читает только папку первого account-а и ответ «Codex молчит» отдаёт прежним списком.
- **Codex молчит.** Ответа нет 10 секунд, ошибка или одна из папок не прочиталась — все Node-ы Codex в этом прогоне остаются и часов не получают. Session-ы
  Claude Code уходят в том же прогоне. Через 10 минут архив спрашивает снова. Старт worfy прогона не ждёт, прогон ждёт Codex не дольше 10 секунд.
- **Codex не запускается зря.** Только если в Project-е есть Node Codex, который пора решать: не живой, не закреплён, без Keep, не тронут дольше порога.
- **Thread-а нет в ответе Codex** (удалён или убран в архив самого Codex) — простой считается от `touchedAt`, как у Session без транскрипта.
- **Возврат сделан, но не совсем как у Claude Code.** Codex не говорит, какие Session живые, поэтому убранный Node возвращается, когда его thread изменился
  после архива. Время берётся из списка, который окно и так читает раз в 30 секунд; отдельно ради этого Codex не запускается.

Что стоит знать:

- Список окна читает только папку первого account-а. Session в папке другого account-а возвращается, лишь когда архив спрашивает Codex о другом Node-е
  этого Project-а. Чтобы возвращать её сразу, список Canvas должен читать все папки; тогда на Canvas появятся и Session-ы этих account-ов.
- Возврат действует и на Node, который человек сам отправил в архив: если Codex в терминале продолжил работу, Node вернётся. У Claude Code живую Session
  отправить в архив нельзя вовсе.
- «Archive finished sessions now» при зависшем Codex отвечает через 10 секунд, и Node-ы Codex в него не попадают; отдельного сообщения об этом нет.
- Codex, который на этой Machine не отвечает никогда, оставляет свои Node-ы на Canvas; убрать их можно кнопкой Archive у Node-а.
- Настоящий Codex не запускался: проверено на fake app-server. То, что `updatedAt` thread-а — время последней записи, взято из уже работающего списка Canvas.
- ADR-0076: решение прежнее, поведение Codex записано в Amendment 2026-12-25.

На коде `main` 9 новых test-ов архива красные. 17 mutant-ов красные; ещё одно условие mutant показал лишним, оно убрано. gate fast не запускался: полный run делает CI.

**После review** (VERIFIED, мелкие замечания):

- Ответ Codex берётся до закрытия его процесса: закрытие больше не входит в 10 секунд. `withCodex` для этого не менялся.
- Новый вопрос не начинается, пока не закрылись процессы всех папок. Раньше отказ одной папки отпускал его, хотя Codex другой ещё висел. Сам отказ
  архив узнаёт сразу и висящую папку не ждёт, поэтому `Promise.allSettled` стоит на закрытии процессов, а не на ответах.
- Новые test-ы: список через `appCodexSessions` доходит до слушателей, упавший слушатель никому не мешает, Node Codex без `touchedAt` решается по
  thread-у, отказ рядом с висящей папкой, ответ до закрытия. 8 mutant-ов красные.
