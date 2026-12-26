# 484 — Autopilot и Session-ы: шесть мелких неправд после сна, main-red, Update и передачи Session

Type: task
Status: claimed 2026-12-26T10:24Z
Branch: worfy-polish/484
Blocked by: None — can start immediately
Source: остатки прежних review и scan-ов, перечитаны в коде 2026-12-26 на `d6e58642a`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Каждый пункт начинается с красного test-а. Пункт, который не подтвердился, не чинится: «Итог» говорит, чем это доказано.

1. **Сон компьютера считается работой.** `settleTimer` и время `wait.grace` в `src/main/autopilot/run.ts` — обычные таймеры: после сна Wave, которая завершала тикеты, сразу считается незаконченной. Ticket 425 уже вычитает сон из `tasksTimer`; здесь то же правило и та же функция.
2. **`main-red` теряет застрявшие тикеты.** `continueTickets` там же: main красный, Run останавливается, а Ticket-ы, которые продолжение должно было взять, в `run-stopped` не названы, и следующий Run их не берёт. Ticket 444 записал это как остаток.
3. **Строка «Continuation …» называет закрытый Ticket.** Wave ждала окна или бюджета, за это время Ticket закрыли. Сам список Wave верный, строка — нет.
4. **`wave-brief` после Update-а идёт без аккаунта Project-а.** `brief` в `src/main/agent/app-orchestrators.ts` и `waveBriefOf` в `src/main/update/wave-boundary.ts`: `gh` внутри скрипта берёт активный аккаунт. Когда он не видит репозиторий, Orchestrator читает «gh exit N» вместо своих PR. Окружение то же, что у других вызовов `gh` этого Project-а (`accountForGh`, `GH_TOKEN`). Непрочитанный Profile не останавливает «continue»: brief идёт как сейчас. Token не попадает ни в log, ни в текст.
5. **Сообщение в минуту передачи Session.** `giveBack` в `src/main/schedules/run.ts`: очередь пуста, агент отвечает медленно, человек пишет. Сообщение уходит в процесс, который ещё unattended, и на запросы разрешения отвечают правила run-а, а не человек. Сообщение ждёт конца передачи, как ждёт уже стоявшая очередь.
6. **Stop, пока процесс запускается, ничего не говорит.** `stopNow` в `src/main/agent/session.ts` без `handle`: в чате нет строки о прерванном ходе. Строка та же, что при обычном Interrupt, один раз.
7. **Чат при снятии паузы неправ, когда Wave забрал новый Update.** `staysWithPerson` в `src/main/agent/continuity.ts`: человек убрал сообщение во время паузы, более новый Update взял Wave в своё ожидание, а чат говорит «does not go by itself», хотя перезапуск в этот Update её продолжит.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления; пункты 5 и 6 на обоих Vendor-ах, где это возможно.
- [ ] Прежние test-ы Autopilot, Schedules, Session, очередей и Update зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts` — 1, 2, 3
- `src/main/agent/app-orchestrators.ts`, `src/main/update/wave-boundary.ts` — 4
- `src/main/schedules/run.ts`, `src/main/agent/session.ts` — 5, 6
- `src/main/agent/continuity.ts` — 7

## Чего не делаем

Masking, окна (485), Harness и Link (486). Русские страницы.
