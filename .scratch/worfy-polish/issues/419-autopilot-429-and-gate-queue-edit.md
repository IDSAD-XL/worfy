# 419 — Autopilot: временный 429 — не исчерпанные Limits, а «Add to queue» во время gate queue не теряется молча

Type: task
Status: claimed 2026-12-25T01:04Z
Branch: worfy-polish/419
Blocked by: 371
Source: scan 2026-12-25 (Autopilot, Limits, очередь), дефекты 1 и 3; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Сервис отвечает «Server is temporarily limiting requests (not your usage limit) · Rate limited». `isLimitsMessage` находит в тексте «usage limit», и `LimitsWait.hitOf` (`src/main/autopilot/limits-wait.ts`) считает это отказом Limits. Если какое-то окно исчерпано раньше (`seven_day_opus`, а run идёт на другой модели), run с Auto-continue ждёт его сброса до нескольких дней, а без него останавливается с `limits-timeout`. Без такого окна он ждёт 30 минут, но говорит «waiting for limits».
2. Machine с ролью `serve`: последний Epic закончен, идёт ход «Process gate queue». «Add to queue» принят, toast говорит «Added … applies after this Wave», но run кончается с `no-ready-wave`: Epic не начат, и об этом никто не сказал (`edit` в `src/main/autopilot/run.ts` не смотрит на `run.gateQueue`).

Red test-ы: `scans/autopilot/zz-scan-429.test.ts` (папка оркестратора), `zz-scan-queue.test.ts` (положить в `test/contract/`).

## Что делаем

- Пункт 1: отказ Limits по тексту — только `isLimitsRefusalText` (общее правило, его добавил 371). Текст 429, который отказом Limits не является, даёт ту же проверку через 30 минут, что и сейчас без окна, но не читает окон: ни старых, ни «самого позднего». Предел ожидания прежний.
- Это не меняет решение владельца Q4 из worfy-retry (429 не входит во временные сбои с паузами 1–60 минут): классификатор `turn-failure.ts` не трогаем, остаётся ожидание, которое уже есть.
- Если в том же ходе пришло событие `rejected`, а текст прямо говорит «not your usage limit», верим тексту.
- Надпись run-а и journal говорят, что сервис ограничил запросы и когда будет новая попытка, а не «waiting for limits». Возьми слова, которые в приложении уже есть; новый вид записи journal-а должен читаться и прежней версией worfy.
- Ручной Auto-continue использует тот же `LimitsWait`: проверь и держи test-ом.
- `API_ERROR` повторён в `src/main/usage/transcript-responses.ts`: если после 371 там осталась копия, убери её.
- Пункт 2: пока идёт ход gate queue, добавление и удаление отвечают отказом с причиной простыми словами: последний Epic закончен, run завершается, запустите Autopilot снова, когда он остановится. Начинать новый Epic из этого места не надо.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления; также настоящий отказ Limits с событием и без него, 429 дважды подряд, перезапуск worfy во время такого ожидания, Codex.
- [ ] Прежние test-ы Autopilot, Limits и Auto-continue зелёные, mutant-ы красные. `docs/features/autopilot.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/limits-wait.ts` — `hitOf`, `plan`
- `src/shared/autopilot/resume-at.ts` — `isLimitsMessage`, `isLimitsRefusalText`, `resumeAt`
- `src/main/autopilot/run.ts` — `edit`, `endGateQueue`
