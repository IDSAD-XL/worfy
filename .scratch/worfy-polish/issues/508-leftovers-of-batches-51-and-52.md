# 508 — Остатки batch-ей 51 и 52: удержанные Ticket-ы Autopilot-а, слова отката переноса, форма Profile после отказа

Type: task
Status: done 2026-12-27T14:43Z
PR: #3533
Branch: worfy-polish/508
Blocked by: None — can start immediately
Source: review-ы 493, 503 и 505, 2026-12-26 и 2026-12-27; номера строк — main `225fe6286`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Background-задача, начатая во время ожидания** (`src/main/autopilot/run.ts`, около `:3043` и `:3694`; показано probe-ом). Живые задачи Session-а смотрят один раз, в начале Run-а. Run ждёт Start window, человек в это время запускает Subagent на Ticket этого Run-а, и Wave всё равно отправляет Ticket. Удерживать Ticket и в этом случае, по состоянию на момент отправки Wave.
2. **Удержанный Ticket и Unknown side effects** (около `:3009`). Continued Run не передаёт удержанные Ticket-ы в `heldTickets`, и внешний вызов без результата у такого Ticket-а остаётся без отметки.
3. **Test-ы без исправления кода, если он верен:** Wave, взявшая Ticket, кончает удержание в журнале (`checkpoint.ts`, mutant, который складывает жизни); удержанный Ticket рядом с Ticket-ом из «Checked, include»; `sayHeld` говорит только тогда, когда Run действительно останавливается.
4. **Падение между `run-stopping` и `run-stopped` при красном main** (около `:2445`, прочитано в коде). Ticket остаётся claimed, и никто его не называет. Ожидающие Ticket-ы Wave-продолжения писать уже в `run-stopping`. Сначала красный test.
5. **Слова отката переноса** (`harness/lib/workflow-move.cjs`). «delete it first» → удалить обычным `rm`: после `git rm -f` напечатанная команда commit-а падает. «its files are back in X», когда ничего не пропадало, → что на стороне X ничего не пропало.
6. **Форма Profile после отказа переноса** (`src/renderer/projects/EditProfile.tsx`). Пока Profile читается заново, поля открыты, и набранное в эту долю секунды теряется: держать поля закрытыми до конца чтения. Неудачное повторное чтение не заменяет форму, которая была, а показывает причину над ней.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления; неподтверждённый пункт записан в «Итог» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-boundary-wait.test.ts test/unit/edit-profile.test.tsx test/unit/autopilot-checkpoint.test.ts test/unit/autopilot-restart.test.ts` exit 0 · mac - · 81240e172d9e49b3efa7ba0230e2636705966c05
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-` and `test/contract/autopilot`, `test/contract/profile-` after the review fixes, exit 0 · mac - · 52566e983a4e4d9ad97d3f3d6c121bd22cd5aa13
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-` and `test/contract/autopilot` after the second review, exit 0 · mac - · 92772ab4e422f8d8a203ac3469cf08163bddd21f
  - evidence: review pass · PR #3529 · - - · e26c94c09de040047babd602d1a333a4e925412c
- [x] Прежние test-ы тронутых модулей и shell test-ы `profile-set*` зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the test files of the touched modules (46 unit, 42 contract) exit 0 · mac - · 81240e172d9e49b3efa7ba0230e2636705966c05
  - evidence: test-run pass · `bash harness/bin/tests/profile-set.test.sh`, `profile-set-move.test.sh`, `profile-set-move-recover.test.sh`, `plugin-neutral.test.sh` exit 0 · mac - · 81240e172d9e49b3efa7ba0230e2636705966c05
  - evidence: test-run pass · `bash harness/bin/tests/profile-set.test.sh`, `profile-set-move.test.sh`, `profile-set-move-recover.test.sh`, `plugin-neutral.test.sh` after the review fixes, exit 0 · mac - · 52566e983a4e4d9ad97d3f3d6c121bd22cd5aa13
  - evidence: review pass · PR #3529 · - - · e26c94c09de040047babd602d1a333a4e925412c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3529 · - - · e26c94c09de040047babd602d1a333a4e925412c

## Где в коде

- `src/main/autopilot/run.ts`, `src/main/autopilot/checkpoint.ts`, `src/main/autopilot/held-tickets.ts`, `harness/lib/workflow-move.cjs`, `src/renderer/projects/EditProfile.tsx`

## Итог

Подтвердились пункты 1, 2, 5 и 6 и одна часть пункта 3; их test-ы красные без исправления. Пункт 4 не подтвердился.

1. **Задача, начатая во время ожидания.** Подтверждено. Run смотрит на живые фоновые задачи Session-а ещё раз, прямо перед отправкой
   каждой Wave (`holdForTasks` в `sendWave`). Если задача жива, `claimed` Ticket-ы, которые Wave взяла бы с собой, удерживаются, и цикл
   решает заново на свежем чтении статусов. Так же удерживается открытый Ticket, чью ветку не удалось прочитать: в ней может быть
   claim. Ticket из «Checked, include» не удерживается: это слово человека. Оно действует и после перезапуска worfy, и в следующем
   Run-е, пока Ticket не взяла Wave или не изменился его статус (`checkedIn`, `unheld` в `checkpoint.ts`): после нового claim-а Wave
   по-прежнему берёт такой Ticket, но живая задача удерживает его, как любой другой. Ticket может быть
   удержан уже после последней `wave-started`, поэтому `run-stopping` и `run-stopped` получили необязательное поле `held`; журнал
   без него читается как раньше, по последней `wave-started`.
2. **Удержанный Ticket и Unknown side effects.** Подтверждено. Continued Run передаёт удержанные Ticket-ы в `heldTickets` (`leftOut`).
   Subagent такого Ticket-а считается, даже если писал последний раз до начала Wave: он работал ещё до неё, а долгий вызов ничего не
   пишет. Отмеченный Ticket continued Run с собой не берёт.
3. **Test-ы.** Wave кончает удержание в журнале, и удержанный Ticket рядом с Ticket-ом из «Checked, include»: код был верен, добавлены
   test-ы. `sayHeld` был неверен: он говорил до последнего чтения статусов, поэтому Run с уже законченным Ticket-ом сообщал, что Ticket
   удержан и задача ещё идёт, и нёс это сообщение в следующий Epic. Теперь это говорит `end`, после чтения и только при живой задаче.
4. **Падение между `run-stopping` и `run-stopped` при красном main.** Не подтверждено, код не менялся. При Stop ожидающие Ticket-ы
   пишутся в `left` строки `run-stopping` с ticket-а 499, test на это есть, и mutant без `left` красный. Без Stop строки `run-stopping`
   нет вовсе: после падения Run продолжается и берёт Ticket, а Discard оставляет его следующему Run-у. На это добавлен test.
5. **Слова отката.** Подтверждено, алгоритм не менялся. «delete it first with a plain rm, not git rm, after which the commit fails»;
   test проверяет, что после `git rm -f` напечатанная команда падает, а после `rm` проходит. Следующий перенос говорит одно из трёх:
   файлы вернулись, «none of its files is missing in X» или «the move had deleted nothing in X yet». `putBack` для этого возвращает
   ещё и число пропавших файлов. Если удалить надо все вернувшиеся файлы или единственный, commit-ить нечего (exit 1, в index остаётся
   `AD`), поэтому причина называет и `git rm -f` вместо commit-а, а отказ, когда файлы уже удалены, — `git rm --cached`. Слова печатает `harness/bin/profile-set`, поэтому изменена и одна строка в нём, хотя в «Где в коде»
   его нет.
6. **Форма Profile.** Подтверждено. После любого ответа переноса и после Save, отклонённого из-за изменённого Profile, поля, «Change
   account…», перенос и Save закрыты, пока Profile не прочитан. Неудачное чтение оставляет форму и правки и показывает причину над
   ней. Изменён и `MoveWorkflow.tsx`: кнопка переноса тоже закрыта.

Найдено по дороге и исправлено: удержание не снималось при переходе к следующему Epic-у очереди. Если удержанный Ticket был смержен, а
его отметка done ещё ждала, следующий Epic брал свой `claimed` Ticket с тем же номером.

Что стоит знать:

- Чья это задача, worfy не знает: посторонняя (dev server) тоже удержит Ticket, пока жива. Задача, начатая после отправки Wave, не видна.
- Run, удержавший Ticket до своей первой Wave, не имеет в журнале Session-а, поэтому оборванный вызов искать негде.
- Продолжение, удержанное перед отправкой, считается одной из двух попыток.
- 51 mutant, все красные (26, затем 14 и 11 после двух кругов review). Сначала выжили восемь: на пять добавлены test-ы, три лишние
  строки убраны.
- После review исправлено: слово «Checked, include» терялось при перезапуске и новом старте; удаление всех вернувшихся файлов;
  непрочитанная ветка; `held` в `run-stopping`.
- Удержанный Ticket, чья непрочитанная ветка потом прочиталась с claim-ом, больше не удержан и остаётся человеку: новый это claim
  или прежний, Run не различает, а взять чужой Ticket хуже.
- gate fast, e2e и окно Electron не запускались; полный набор test-ов — CI.
