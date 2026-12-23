# 332 — После перезапуска прерванные Session не теряются ни в одном Project-е

Type: task
Status: done 2026-12-23T15:44Z
PR: #3326
Branch: worfy-polish/332
Blocked by: None — can start immediately
Source: чтение хранения и восстановления Session на main `ffebe36ba` агентом Orchestrator-а, 2026-12-23; test-ы, которые это показывают, красные

Кто: агент. Глубина review — `medium`.

## Что происходит

1. worfy закрылся (crash, Update), когда в Project-ах A и B шла работа. После запуска `Continuity.run()` (`src/main/agent/continuity.ts`) читает
   `live-sessions.json` каждого Project-а в цикле, уже продолжив все Session прежних, а это чтение transcript-ов, открытие Session и до 9,5 с
   на живой старый процесс. Человек тем временем пишет Orchestrator-у B, `schedule()` (`src/main/agent/live-sessions.ts`) переписывает файл B
   записями нового запуска, и записи прерванных Session пропали: ни продолжения, ни chip-а «Interrupted by restart», ни их очереди.
   Orchestrator B получает неверное «worfy restarted at … which cut off your previous turn».
2. По коду, без test-а: то же делает продолжение Run-а Autopilot-а (`src/main/ipc/autopilot.ts`), которое идёт параллельно; и второй crash, пока
   продолжается первая Session, стирает записи остальных Session того же Project-а.
3. Сообщение очереди, в котором была только картинка, после перезапуска уходит агенту пустым: `queueEntries()` оставляет запись без текста и
   файлов, `adoptQueue()` отправляет её без проверки, которая есть в `send()`. Потеря самой картинки — записанный предел
   (`docs/features/sessions.md`), notice о ней верный.

## Что делаем

- Записи всех Project-ов прочитаны до первого продолжения и до того, как новый запуск может переписать файл любого из них.
- Запись, по которой решения ещё нет, остаётся в файле: crash посреди восстановления её не теряет, а решённая второй раз не продолжается
  (cap и правило часа прежние).
- Session, которую человек начал сам до её очереди, не получает слов о прерванном turn-е, если её turn не был прерван.
- Запись очереди без текста и файлов не отправляется; её картинки остаются в счёте `lostImages`.

## Готово, когда

- [ ] Test: два Project-а, в B пишут, пока продолжается A, — записи B решены верно, очередь цела; красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity-order.test.ts test/unit/live-sessions.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/unit/continuity-rules.test.ts --repeats 9` exit 0 · mac - · f2b2f902b6bc5097c8d7787b015461268feed495
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts --repeats 9` exit 0 · mac - · edab19ab4386613ef0ac426ae7d325f517d254c5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/contract/layout-archive.test.ts test/contract/archive-ticks.test.ts --repeats 9` exit 0 · mac - · f5f1e7d380dea3721c25ca4c45de7b7c2d4f7196
- [ ] Test: crash после первой из трёх Session одного Project-а — следующий старт решает остальные две, первую не повторяет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity-order.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/unit/continuity-rules.test.ts --repeats 9` exit 0 · mac - · f2b2f902b6bc5097c8d7787b015461268feed495
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts --repeats 9` exit 0 · mac - · edab19ab4386613ef0ac426ae7d325f517d254c5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/contract/layout-archive.test.ts test/contract/archive-ticks.test.ts --repeats 9` exit 0 · mac - · f5f1e7d380dea3721c25ca4c45de7b7c2d4f7196
- [ ] Test: Run Autopilot-а продолжается одновременно с восстановлением Session другого Project-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/unit/continuity-rules.test.ts --repeats 9` exit 0 · mac - · f2b2f902b6bc5097c8d7787b015461268feed495
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts --repeats 9` exit 0 · mac - · edab19ab4386613ef0ac426ae7d325f517d254c5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/contract/layout-archive.test.ts test/contract/archive-ticks.test.ts --repeats 9` exit 0 · mac - · f5f1e7d380dea3721c25ca4c45de7b7c2d4f7196
- [ ] Test: сообщение только с картинкой не уходит пустым, notice прежний; красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/unit/continuity-rules.test.ts --repeats 9` exit 0 · mac - · f2b2f902b6bc5097c8d7787b015461268feed495
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts --repeats 9` exit 0 · mac - · edab19ab4386613ef0ac426ae7d325f517d254c5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts test/contract/asks-hub.test.ts test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts test/unit/live-sessions.test.ts test/contract/update-wave-boundary.test.ts test/contract/layout-archive.test.ts test/contract/archive-ticks.test.ts --repeats 9` exit 0 · mac - · f5f1e7d380dea3721c25ca4c45de7b7c2d4f7196
- [ ] `docs/features/sessions.md` и страница о продолжении после перезапуска обновлены. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 17 mutants, each run of the tests exit 1 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
  - evidence: test-run pass · `python3 mutants.py` 48 mutants, each run of the tests exit 1 · mac - · f2b2f902b6bc5097c8d7787b015461268feed495
  - evidence: test-run pass · `python3 mutants.py` 65 mutants, each run of the tests exit 1 · mac - · edab19ab4386613ef0ac426ae7d325f517d254c5
  - evidence: test-run pass · `python3 mutants.py` 15 mutants, each run of the tests exit 1 · mac - · f5f1e7d380dea3721c25ca4c45de7b7c2d4f7196
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3323 · - - · 052b74b0b42be76514686c1fa700b9055b7de4a7

## Где в коде

- `src/main/agent/continuity.ts`
- `src/main/agent/live-sessions.ts`

## Итог

Перезапуск больше не теряет прерванные Session ни в одном Project-е, пока по ним нет решения. Файл `live-sessions.json`
читает и пишет один модуль, `LiveSessions`; `Continuity` берёт записи у него, а не с диска.

- **Порядок при старте.** `LiveSessions.before` читает файл Project-а один раз, перед первой своей записью в него. Поэтому не
  важно, кто начал первым: человек, Run Autopilot-а или сами окна. `Continuity.run` берёт записи всех Project-ов до
  первого продолжения.
- **Запись без решения остаётся в файле** рядом с записями нового запуска. Продолженная Session уходит из файла сразу
  (`release`). Продолжение считается в cap до старта Session: старт, который роняет worfy, не повторяется без конца. Старт,
  в котором Session отказала, из счёта убирается (`notContinued`).
- **Chip «Interrupted by restart» переживает перезапуски.** Запись Session Node с chip-ом, с любой причиной, лежит в файле, пока
  Continue не отдал сообщение и очередь или человек не возобновил Session из History. Об этом говорит сам Session Node
  (`restartSettled` в `node-sessions.ts`), сразу, поэтому очередь не удваивается. Если Session взяла сообщение, но не очередь,
  в файле остаётся одна очередь. Каждый старт решает по такой записи заново: отказавшая Session пробует снова в пределах часа.
- **В Session писали после старта.** Она не получает «продолжай с места остановки», какой бы ни была оборванная команда:
  возвращается только очередь, удержанная, со строкой о причине (`WORKED_REASON`). Вопрос задаётся дважды, до чтения transcript-а и
  перед самым стартом. Оборванный turn такой Session уходит и из файла, так что crash его не вернёт. У Session Node строка с
  причиной приходит и без очереди.
- **Session продолжили мимо worfy**, в терминале: в её transcript-е есть сообщение человека новее последнего события, которое
  записал worfy (`personWroteSince`, Claude Code и Codex). Это та же `WORKED_REASON`. Запас 35 с: время события worfy пишет раз в
  30 с, и сообщение оборванного turn-а может быть настолько новее. Сообщение из терминала в эти 35 с считается частью turn-а.
- **Автоматический архив не берёт Node, который ждёт** решения или Continue, сколько бы worfy ни был закрыт; «Archive finished
  sessions now» его тоже не предлагает. Архив спрашивает `LiveSessions.waitingNodes`, по id Node. В `running` архива эти Session
  не добавлены: тогда Archive руками был бы отклонён, а Node из архива возвращался бы сам. Archive на самом Node по-прежнему его убирает.
- **`layout.json` не прочитался** (ошибка чтения файла): запись остаётся до следующего старта. Убирает её только прочитанный Layout,
  в котором Node нет или он в архиве (`NodeGoneError`). Файл с испорченным JSON worfy, как и раньше, откладывает в сторону
  и начинает с пустого Canvas: Node там нет, и запись уходит.
- **Node в архиве** chip-а больше не показывает: старт, который нашёл его в архиве, убирает запись. До следующего старта возврат из
  архива вернёт chip с очередью, а в «Needs you» его нет сразу. Node, скрытый руками, держит chip, запись и Ask, как раньше.
- **Node убрали, пока Project на паузе.** Снятие паузы продолжает остальные Session Project-а.
- **Node работает раньше своей очереди.** В файле остаётся одна запись, старые сообщения перед новыми (`withUndecided`).
  Пока Orchestrator у Run-а, очередь ждёт отдельной записью.
- **Orchestrator на другой session** (новый разговор, Run) сообщения не получает: очередь возвращается удержанной, при
  Run-е — после него.
- **Сообщение только с картинкой** не отправляется (`deliverRestart`), notice о картинке прежний. `session.ts` не менялся.

Отдельной страницы о продолжении после перезапуска нет, это раздел «After a restart» в `sessions.md`; обновлена и строка о
файле в `storage-and-diagnostics.md`. Кроме файлов из «Где в коде» изменены `node-sessions.ts` и `app-node-sessions.ts`: только
они знают, когда Continue отдал то, что держит chip. В архиве изменены `src/main/layout/archive.ts` и `src/main/index.ts`. Ask Node-а в архиве убирает `src/main/asks/sources.ts`.

Осталось как было: Orchestrator с очередью, который не открылся, при следующем старте получает очередь без сообщения (решение
тикета 183). Без очереди его запись теперь остаётся целой.

Test «a Run took the Orchestrator…» зависал примерно раз на 300 повторов. Причина была в test-е: последняя запись файла от
прошлого повтора попадала в папку следующего и стирала его запись. Теперь test закрывает watcher в порядке приложения и ждёт
начатую запись; 2440 повторов прошли.

gate fast не запускался: полный run делает CI. Настоящий crash приложения и Windows здесь не проверялись.
