# 396 — Законченный run по расписанию не становится Interrupted, когда worfy перезапускается или закрывается

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` на 9 изменённых файлах test-ов Schedules и Update exit 0; на прежнем src 17 test-ов красные · mac - · 61abc76154d8d8400c7be64d4299900f93ab6613
- [x] Прежние test-ы Schedules и Update зелёные, mutant-ы красные. `docs/features/schedules.md` и `updates.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` весь набор exit 0; 21 из 22 mutant-ов красный, последний эквивалентен · mac - · e6dd8a25c1efad7c7dc06cea9653cf62eb073750
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` на test-ах Schedules, Update и исходников, 88 файлов, exit 0; после review 29 mutant-ов красные · mac - · 61abc76154d8d8400c7be64d4299900f93ab6613
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3397 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `src/main/schedules/run.ts`
- `src/main/update/idle.ts`
- `src/main/ipc/update.ts`
- `docs/features/schedules.md`
- `docs/features/updates.md`

Implementer добавил к списку: `src/shared/schedules/schedule.ts` (поле `closing`), `src/main/schedules/scheduler.ts`, `src/main/schedules/store.ts`, `src/main/ipc/schedules.ts` (маскировка для Linked machine),
`src/main/schedules/app.ts`, `src/main/schedules/repositories.ts`, `src/main/agent/continuity.ts` (`allPreviousGone`), `docs/adr/`, `src/main/update/restart.ts`, `src/shared/ipc/update.ts`, `src/renderer/settings/UpdatesBlock.tsx` (комментарий) и `src/renderer/update/store.ts` (слова ожидания). `src/main/ipc/update.ts` менять не пришлось: он спрашивает `idle()`.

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
- Прежняя версия worfy после roll back не знает `closing` и считает такую строку оборванной, как сейчас.

**После review** (VERIFIED, мелкие замечания):

- Перед уборкой после старта worfy ждёт прежний процесс Session так же, как перед продолжением (7,5 с, затем останавливает его). Если процесс остался, Session идёт в другой программе или человек уже открыл
  Session в этой папке, worktree остаётся на строке. Ждёт только эта строка: другие Schedule-ы, даты и старт worfy идут дальше. Неудача в счёт трёх подряд попадает сразу, до запуска новых дат.
- Папка, которую git успел удалить, пока worfy закрывался, больше не «worktree kept»: worktree снят со строки, ветка удалена, пока стоит на base. Ветка с commit-ами остаётся и названа («branch kept»). Для
  нескольких репозиториев так же. Если git такой worktree ещё перечисляет, строка его держит, и Remove worktree доступен, даже когда папки run-а уже нет.
- Выход worfy, пока прерывается run, у которого вышли 2 часа, даёт Timed out, а не Interrupted.
- Test-ы: сбой уборки нескольких репозиториев, повторный `finish()`, слова отказа, `endedAt` run-а без Session. ADR-0089 и ADR-0108 получили Amendment.

- Второй раунд: черновики review помечены как «ещё пишутся» до ожидания процесса, а не после; прежние процессы Session ищутся, пока не останется ни одного (сирота и терминал человека сразу); папка, которую нельзя
  посмотреть, не считается удалённой. Продолжение оборванных Session-ов по ADR-0108 прежнее. Прежний процесс Codex worfy не ищет, это сказано в Amendment и в `docs/features/schedules.md`.

Session без id от Vendor-а (`pending-…`) по процессу не найти, поэтому её чистый worktree после старта остаётся. Повтор записи при полном диске не сделан: заметка на потом.

Проверено: весь набор vitest, 1288 файлов, exit 0; на прежнем коде 17 новых и изменённых test-ов красные. 22 mutant-а: 21 красный, один эквивалентен (проверка `project !== null`
в `putAway`: без неё сбой ловит `cleanUp`, а typecheck её требует). С `--repeats 9` красные два test-а переключателей в `test/unit/updates-block.test.tsx`; на прежнем коде они красные так же: состояние
переключателя остаётся между повторами. После review: test-ы Schedules и Update и test-ы исходников, exit 0, и ещё 34 mutant-а, все красные. gate fast не запускался: полный run делает CI.
