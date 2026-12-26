# 481 — Сложенная очередь Orchestrator-а помнит, почему ждёт, и два остатка «continue <epic>»

Type: task
Status: claimed 2026-12-26T07:54Z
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
- [ ] Прежние test-ы очередей, перезапуска и Orchestrator-а зелёные; `docs/features/updates.md` и `docs/features/sessions.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/continuity.ts`, `src/main/agent/orchestrator.ts`, `src/main/agent/live-sessions.ts` — очереди и Wave
- `src/main/vendors/codex/session.ts` — совет

## Чего не делаем

Masking (`src/main/agent/session/masking.ts`, `src/shared/masking/`, `src/main/masking/`): его меняет 482. Русские страницы.
