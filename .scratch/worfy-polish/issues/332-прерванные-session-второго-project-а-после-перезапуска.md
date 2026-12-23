# 332 — После перезапуска прерванные Session не теряются ни в одном Project-е

Type: task
Status: claimed 2026-12-23T05:51Z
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
- [ ] Test: crash после первой из трёх Session одного Project-а — следующий старт решает остальные две, первую не повторяет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity-order.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
- [ ] Test: Run Autopilot-а продолжается одновременно с восстановлением Session другого Project-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity-order.test.ts test/contract/app-orchestrators-pause.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
- [ ] Test: сообщение только с картинкой не уходит пустым, notice прежний; красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts --repeats 9` exit 0 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
- [ ] `docs/features/sessions.md` и страница о продолжении после перезапуска обновлены. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 17 mutants, each run of the tests exit 1 · mac - · d14ba822223c14e73e29ee420f5dabd520b61928
- [ ] CI PR-а зелёный.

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
  (`release`). Session с chip-ом уходит со следующей записью файла (`decided`), как и раньше. Продолжение считается в cap
  до старта Session: старт, который роняет worfy, не повторяется без конца.
- **Node работает раньше своей очереди.** В файле остаётся одна запись: её turn или оборванный, старые сообщения перед новыми
  (`withUndecided`). Пока Orchestrator у Run-а, очередь ждёт отдельной записью.
- **Слова о прерванном turn-е.** Orchestrator, turn которого не прерывался, их не получает. Если до его очереди человек начал новый
  разговор или Orchestrator взял Run, сообщения тоже нет: очередь возвращается удержанной, при Run-е — после него.
- **Сообщение только с картинкой** не отправляется (`deliverRestart`), notice о картинке прежний. `session.ts` не менялся.

Уточнена фраза `docs/features/sessions.md` о Session Node, запущенном руками до решения. Она обещала «без сообщения» всегда, а
код и раньше отправлял его, если правила разрешают продолжить. Отдельной страницы о продолжении после перезапуска нет, это
раздел «After a restart» в `sessions.md`; обновлена и строка о файле в `storage-and-diagnostics.md`.

Осталось как было: chip «Interrupted by restart» без нажатого Continue теряется при втором перезапуске, если в Project-е
что-то записало файл (комментарий `shortcut` в `continuity.ts`).

Три test-а probe-а были красными на прежнем коде: очередь B, лишнее «worfy restarted», пустое сообщение. 17 mutant-ов, все
красные; два сначала выжили, test-ы дополнены. gate fast не запускался: полный run делает CI. Настоящий crash приложения и
Windows здесь не проверялись.
