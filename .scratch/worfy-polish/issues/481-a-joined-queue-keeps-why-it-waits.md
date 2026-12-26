# 481 — Сложенная очередь Orchestrator-а помнит, почему ждёт, и два остатка «continue <epic>»

Type: task
Status: done 2026-12-26T09:10Z
PR: #3498
Branch: worfy-polish/481
Blocked by: None — can start immediately
Source: остатки review ticket-ов 474, 478 и 480, перечитаны в коде 2026-12-26 на `c0b23c1c7`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Очередь теряет отметку Interrupt, когда две очереди складываются.** После ticket-а 478 очередь несёт `interrupted`: заголовок над ней говорит «Held after Interrupt», а не «Held». Три места складывают две очереди и строят новую без этой отметки: `runQueuesApart` и `withWaiting` в `src/main/agent/continuity.ts` и `giveKept` в `src/main/agent/orchestrator.ts` (сюда же то, что кладёт в `kept` и `setAside`). Отметка остаётся, если она была хотя бы у одной из сложенных очередей, как в `heldQueue` (`src/main/agent/live-sessions.ts`) и в `node-sessions.ts`. По возможности одна общая функция вместо четырёх правил. Проверить остальные места, где очередь собирается заново, и назвать их в «Итоге».
2. **Wave, отпущенная в этом запуске worfy и придержанная человеком.** `staysWithPerson` в `src/main/agent/continuity.ts`: в редкой цепочке (человек придержал, перезапуск, пауза Project-а, неудавшийся Update, второе сообщение) чат говорит две вещи, которые противоречат друг другу, и Epic ждёт «continue» от руки. Сначала показать цепочку красным test-ом. Потом решать такую Wave через `oneWave`, как остальные. Если цепочка недостижима, доказать это в «Итоге» и ничего не менять.
3. **Нет test-а, что `heldWave` держит только сообщение человека.** Mutant, который держит там любое сообщение, остаётся зелёным. Добавить test, который его ловит.
4. **Codex: совет не по причине.** `appGithubFailure` в `src/main/vendors/codex/session.ts` на любую `AccountUnreadError` советует починить Profile. Когда Profile не прочитан, потому что нет node или скрипт не ответил вовремя, совет другой: та же функция причины, что взял ticket 480 для строки Health в `src/main/first-run/checks.ts`.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления (пункт 3 — красный на названном mutant-е).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 6 changed test files exit 0; 15 of the new tests were red on the base (points 1, 2, 4), point 3 red on the named mutant; 15 mutants red · mac - · f3601d9d52ccca799d48c8e407d73f195efd62a7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 7 test files of the joined queue exit 0; the test of the review finding was red first · mac - · 4a1484a37f59cfc77cf41793da8275817c161548
  - evidence: review pass · PR #3496 · - - · e6775b562e1597c72e10661110126c1ba624ceba
- [ ] Прежние test-ы очередей, перезапуска и Orchestrator-а зелёные; `docs/features/updates.md` и `docs/features/sessions.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 165 test files of the touched modules and their callers exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · f3601d9d52ccca799d48c8e407d73f195efd62a7
  - evidence: review pass · PR #3496 · - - · e6775b562e1597c72e10661110126c1ba624ceba
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/continuity.ts`, `src/main/agent/orchestrator.ts`, `src/main/agent/live-sessions.ts` — очереди и Wave
- `src/main/vendors/codex/session.ts` — совет

## Чего не делаем

Masking (`src/main/agent/session/masking.ts`, `src/shared/masking/`, `src/main/masking/`): его меняет 482. Русские страницы.

## Итог

Подтвердились все четыре пункта.

1. **Сложенная очередь помнит Interrupt.** Правило одно: `interruptIn` (`src/main/agent/queue.ts:67`) — отметка остаётся, если она была хотя бы у одной из очередей, в которой есть сообщения.
   Его берут `heldQueue` (записи живых Session-ов), `joined` в `node-sessions.ts` и Orchestrator: `keep`, `giveKept`, `relaunch`. `runQueuesApart` и `withWaiting` складывают через `heldQueue`.
   Очередь, которую отложил Start now (`SetAside`), теперь несёт отметку сама, и её запись в `live-sessions.json` тоже.
2. **Чат больше не говорит две вещи сразу.** Цепочка достижима: человек придержал Epic, worfy перезапустилась, Project на паузе, человек написал и его ход идёт, Update не удался и отпустил новую Wave, человек поставил второе сообщение.
   Чат говорил «removing it lets the Epic go on», а при снятии паузы «does not go by itself after the restart», и снятое сообщение Epic не отпускало. То же с Interrupt вместо второго сообщения.
   Теперь `resume` (`src/main/agent/continuity.ts:741`) спрашивает о такой Wave то же, что об остальных: пока человек держит, она ждёт; сняли сообщение — уходит через `oneWave`.
   Wave, которую держат только с прошлого запуска worfy, по-прежнему решает человек: на это есть test ticket-а 474, он зелёный.
3. **`heldWave` держит только сообщение и Interrupt человека.** Код верен, добавлен test: сообщение Run-а, которое ждало при прежней Wave, не держит Wave следующего Update-а. На названном mutant-е он красный.
4. **Совет Codex идёт от причины.** `AccountUnreadError` несёт причину (`unreadCause`), а текст даёт `unreadStep` (`src/main/first-run/checks.ts:685`), общий со строкой Health; различается только конец: «check again» или «start the Codex Session again».

**Где ещё очередь собирается заново:**

- `live-sessions.ts`: `withUndecided` (два места) и `waiting` брали отметку у прежних записей, но не у отложенной Start now. Исправлено.
- Копируют очередь целиком, отметка была и осталась: `without`, `queueAlone` (в двух файлах), `keepQueue`, `queueEntries`, `workedAgain`, `startOver`, `handOverQueue`, `run-queue.ts`, первая передача в `giveBack` (`src/main/schedules/run.ts`).
- `giveBack`, вторая передача: очередь отпускается, и только если Interrupt не было. Отметка не нужна.
- `MessageQueue.adopt` складывает по своему правилу: отметка принятой очереди считается, только если та удержана. Не менялось.

Вне списка файлов: `queue.ts` и `node-sessions.ts` (общая функция), `src/main/workflow/profile.ts` и `src/main/first-run/checks.ts` (причина и совет), `docs/features/vendors.md` и `storage-and-diagnostics.md` (строка GitHub access краснеет и при непрочитанном Profile, а страницы об этом молчали).

**После review:** пустая очередь свою отметку больше не передаёт. Перезапуск убирал из прерванной очереди слово Update-а, и «Held after Interrupt» вставал над сообщением, которое никто не прерывал. Test был красным до исправления.

Проверено:

- На прежнем коде красные 15 новых test-ов: пункт 1 — 10, пункт 2 — 2, пункт 4 — 3.
- 15 mutant-ов красные. Два сначала выжили (`relaunch` без отметки самой Session и `joined` в `node-sessions.ts`), на них добавлены test-ы; на прежнем коде эти test-ы зелёные.
- Шесть изменённых test-файлов с `--repeats 9`, 165 test-файлов затронутых модулей и тех, кто их вызывает, typecheck, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.

Не проверено: окно приложения, e2e, настоящие Claude Code и Codex, Windows и Linux (их проверит CI). Весь набор test-ов и gate fast по брифу не запускались.
