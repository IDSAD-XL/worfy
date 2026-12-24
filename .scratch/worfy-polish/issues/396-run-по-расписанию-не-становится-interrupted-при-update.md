# 396 — Законченный run по расписанию не становится Interrupted, когда worfy перезапускается или закрывается

Type: task
Status: claimed 2026-12-24T17:08Z
Branch: worfy-polish/396
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красными test-ами (scan schedules, 1 и заметка о пустой ошибке): worfy-orch/scans/sched/scan-sched-quit.test.ts, scan-sched-empty.test.ts

Кто: агент. Глубина review — `high`: Update и работа без человека.

## Что происходит

1. Run по расписанию закончил ход. Исход пишется только после выхода процесса (до 7,5 с), уборки git и `endReviews` (`src/main/schedules/run.ts`, `finish()`).
   «Restart when idle» в это время считает worfy свободным и перезапускает: после старта run назван «Interrupted: worfy restarted during the run…», законченная Session может получить
   «continue» и снова тратить Limits. Обычный выход в эти секунды даёт то же.
2. Пока run делает worktree (`git fetch`, до 120 с), Session ещё нет, и worfy тоже считается свободным: `src/main/update/idle.ts` и `src/main/ipc/update.ts` не учитывают `scheduledRunsInFlight()`.
3. Пустой текст ошибки (`''`) оставляет строку истории Running навсегда: `run.ts:468` берёт `??`, запись не проходит схему.

## Что делаем

- **1.** Исход, который уже известен, записан до ожидания процесса и уборки; то, что стало известно после уборки, дописывается в ту же строку. Законченная Session после старта «continue» не получает.
- **2.** Идущий run по расписанию — это работа: Update ждёт его, и на экране ожидания видно, чего он ждёт (тем же способом, что другие причины). Ожидание не бесконечно: пределы у шагов run-а уже есть.
- **3.** Пустая ошибка получает слова.

## Готово, когда

- [ ] Test-ы на три пункта, красные без исправления; test на выход во время уборки и на сбой уборки после записи исхода.
- [ ] Прежние test-ы Schedules и Update зелёные, mutant-ы красные. `docs/features/schedules.md` и `updates.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/run.ts`
- `src/main/update/idle.ts`
- `src/main/ipc/update.ts`
- `docs/features/schedules.md`
- `docs/features/updates.md`
