# 419 — Autopilot: временный 429 — не исчерпанные Limits, а «Add to queue» во время gate queue не теряется молча

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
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

- [x] Test-ы на каждый пункт, красные без исправления; также настоящий отказ Limits с событием и без него, 429 дважды подряд, перезапуск worfy во время такого ожидания, Codex.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs autopilot limits auto-continue orchestrator-continue continue-countdown flight-recorder assistant --repeats 9 -t "ticket 419"` exit 0 · mac - · ade1ad0eb16680a8709c2a43e8505a9faf285ebe
- [x] Прежние test-ы Autopilot, Limits и Auto-continue зелёные, mutant-ы красные. `docs/features/autopilot.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs autopilot limits auto-continue orchestrator-continue continue-countdown codex-orchestrator canvas-actions flight-recorder assistant usage` exit 0 · mac - · ade1ad0eb16680a8709c2a43e8505a9faf285ebe
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3427 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/autopilot/limits-wait.ts` — `hitOf`, `plan`
- `src/shared/autopilot/resume-at.ts` — `isLimitsMessage`, `isLimitsRefusalText`, `resumeAt`
- `src/main/autopilot/run.ts` — `edit`, `endGateQueue`

## Итог

- **Временный 429 — не отказ Limits.** Текст «API Error: … (not your usage limit)» больше не заставляет run ждать чужое окно. Новая попытка — через 30 минут, окна не читаются, предел прежний:
  24 часа, потом `limits-timeout` со своим объяснением. Настоящий отказ Limits, с событием и без него, работает как раньше.
- **Слова.** Строка run-а: `API error (rate limited) · next try 14:20`; строка над полем ввода: `API error (rate limited) · next try in 27:40`. Сообщение Orchestrator-у говорит, что пауза была
  не из-за Limits. Если в том же ожидании Limits тоже отказали, пауза названа паузой Limits.
- **Ручной Auto-continue и Session на Canvas** ждут так же, и notice в chat говорит про API, а не про Limits.
- **Очередь.** Пока идёт ход «Process gate queue», добавление и удаление отвечают отказом: «Autopilot has no Wave left to run and is finishing: its queue no longer changes. Start Autopilot again
  once it has stopped».

Что решено и что стоит знать:

- Отказ не говорит «последний Epic закончен», как предлагал ticket: этот ход идёт и тогда, когда run останавливается на заблокированных Ticket-ах, а в очереди ещё есть Epic-и.
- Нового вида записи в journal-е нет. У `waiting-until` появились поля `cause: "rate-limited"` и `message`, а `limits-hit` перед ней не пишется. Прежняя версия worfy лишние поля отбрасывает и ждёт
  до того же времени, как при отказе Limits. По той же причине в состоянии run-а осталось `waitingFor: limits` с новым полем `rateLimited`.
- Если в том же ходе пришло `rejected`, а текст говорит только «API Error: Rate limited», без «not your usage limit», это по-прежнему отказ Limits.
- В `transcript-responses.ts` копии `API_ERROR` уже нет, файл не менялся. `turn-failure.ts` не тронут.
- Кроме файлов из «Где в коде» изменены те, кто читает это ожидание: journal, checkpoint, длительность Wave, Flight Recorder, IPC, `orchestrator-continue.ts`, notice и сводка Assistant-а.
- Не исправлено: Session на Canvas, которую после такой паузы продолжает Assistant, получает прежний текст «the Limits refused your previous turn» (`src/shared/assistant/actions.ts`). Так было и раньше.

Проверено: test-ы scan-а красные на базе и зелёные с исправлением, 17 mutant-ов красные, test-ы вокруг Autopilot, Limits, Auto-continue, Assistant-а и Flight Recorder-а зелёные. Не проверялись окно Electron,
e2e, Windows и настоящий 429 от API.

gate fast красный, 3 test-а, ни один не из этого diff-а. `plugin-neutral.test.sh` красный и на базе: в `harness/hooks/tests/rules-hooks.test.sh:1645` стоит «worfy-polish ticket 371». Пока строку не
исправят, CI PR-а тоже будет красным. Два test-а `terminal-snippet.test.ts` упали под нагрузкой, отдельно весь файл зелёный.
