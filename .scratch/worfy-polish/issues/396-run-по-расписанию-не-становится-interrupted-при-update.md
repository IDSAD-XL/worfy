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

- [x] Test-ы на три пункта, красные без исправления; test на выход во время уборки и на сбой уборки после записи исхода.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/unit/schedule-scheduler.test.ts test/unit/update-idle.test.ts test/contract/schedule-review-drafts.test.ts` exit 0; на прежнем src 17 test-ов красные · mac - · e6dd8a25c1efad7c7dc06cea9653cf62eb073750
- [x] Прежние test-ы Schedules и Update зелёные, mutant-ы красные. `docs/features/schedules.md` и `updates.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` весь набор exit 0; 21 из 22 mutant-ов красный, последний эквивалентен · mac - · e6dd8a25c1efad7c7dc06cea9653cf62eb073750
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/run.ts`
- `src/main/update/idle.ts`
- `src/main/ipc/update.ts`
- `docs/features/schedules.md`
- `docs/features/updates.md`

Implementer добавил к списку: `src/shared/schedules/schedule.ts` (поле `closing`), `src/main/schedules/scheduler.ts`, `src/main/schedules/store.ts`, `src/main/ipc/schedules.ts` (маскировка для Linked machine),
`src/main/update/restart.ts`, `src/shared/ipc/update.ts` и `src/renderer/update/store.ts` (слова ожидания). `src/main/ipc/update.ts` менять не пришлось: он спрашивает `idle()`.

## Итог

- **Законченный run остаётся законченным.** В момент конца, до любого ожидания, на строку истории пишется `closing`: время и исход. Пока закрывается Session и идёт уборка, окно показывает
  Running, а не Done. Последняя запись ставит исход в ту же строку. Если worfy закрылся, упал или поставил Update между этими записями, следующий старт доделывает уборку, ставит тот же исход
  и один раз присылает его уведомление. Session не продолжается.
- **Update ждёт run по расписанию** от его даты до конца уборки, в том числе во время `git fetch`. То же для Wave boundary и roll back. Текст ожидания и отказа называет «scheduled run».
- **Ожидание конечно.** У всех шагов предел был, кроме одного: передача Session человеку ждала ответа agent-а без предела. Теперь не больше 60 секунд. Session, которая ждёт разрешения, держала
  Update и раньше; run с исходом Needs you закончен и его не держит.
- **Пустая ошибка** хода или Session получает слова, строка больше не остаётся Running.

Что стоит знать:

- Чистый worktree run-а, который не успел закрыться, убирает следующий старт: раньше он оставался с Interrupted. Время конца в истории — конец работы, а не конец уборки.
- Сбой уборки оставляет worktree на строке, исход при этом пишется.
- Crash между `git worktree remove` и записью сразу после него оставляет на строке имя удалённого worktree; Remove worktree с этим справляется.
- Прежняя версия worfy после roll back не знает `closing` и считает такую строку оборванной, как сейчас.

Проверено: весь набор vitest, 1288 файлов, exit 0; на прежнем коде 17 новых и изменённых test-ов красные. 22 mutant-а: 21 красный, один эквивалентен (проверка `project !== null`
в `putAway`: без неё сбой ловит `cleanUp`, а typecheck её требует). С `--repeats 9` красные два test-а переключателей в `test/unit/updates-block.test.tsx`; на прежнем коде они красные так же: состояние
переключателя остаётся между повторами. gate fast не запускался: полный run делает CI.

**Вопрос владельцу.** ADR-0089, пункт 5, перечисляет, что держит «Restart when idle», и run по расписанию там не назван; ADR-0108 не говорит о run-е, который уже закончился. Рекомендация: короткий Amendment
к обоим. Код и страницы docs уже говорят новое; ADR этот ticket не менял.
