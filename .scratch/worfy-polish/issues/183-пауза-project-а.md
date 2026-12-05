# 183 — Пауза Project-а: ничего нового не стартует, идущие turn-ы доходят до конца

Type: task
Status: done 2026-12-03T03:32Z
PR: #2552
Branch: worfy-polish/183
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 (тема claude-projects-parity, Q5, пункт 5д: «все да») —
[просьба Product Session](../../../docs/product/claude-projects-parity/для-orchestrator-а-polish.md), раздел 4;
[заметка темы](../../../docs/product/claude-projects-parity/research-что-уже-есть-разговор-library-удобства.md),
раздел C, строка C11.

Кто: агент. Глубина review — `high`: пауза проходит через три механизма.

## Что происходит

- Мягкая остановка есть только у Autopilot: «Stop autopilot is graceful: the run sends no new Wave»
  (`docs/features/autopilot-faults.md:77`); Orchestrator получает сообщение «take no new Tickets, finish the ones in
  work» (`docs/features/autopilot-faults.md:84-85`).
- Паузы на весь Project нет. Сами по себе в Project-е стартуют три механизма:
  - продолжение Session после перезапуска worfy (`docs/features/sessions.md:35-37`);
  - Auto-continue (`docs/features/sessions.md:341-342`);
  - Wake the Orchestrator у Assistant-а (`docs/features/assistant.md:276-278`).

## Что строить

1. Одна кнопка паузы Project-а. После неё в Project-е ничего нового не стартует, а идущие turn-ы доходят до конца.
2. Паузу проводят все три механизма: продолжение Session после перезапуска worfy, Auto-continue и Wake the Orchestrator
   у Assistant-а.
3. Снятие паузы возвращает всё как было.

## Где в коде

- `src/main/agent/live-sessions.ts`, `src/main/agent/continuity.ts` — продолжение Session после перезапуска worfy.
- `src/main/agent/orchestrator-continue.ts` — Auto-continue.
- `src/main/assistant/actions/closed-list.ts` — Wake the Orchestrator.
- `docs/features/sessions.md`, `docs/features/assistant.md` — feature pages трёх механизмов.

## Готово, когда

- [ ] На паузе Project-а продолжение Session после перезапуска worfy, Auto-continue и Wake the Orchestrator у
  Assistant-а ничего не стартуют в этом Project-е. Test на каждый из трёх механизмов, красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts` exit 0 · mac - · e8ba2c33767a5d54d343653af8d0b8f331597463
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/unit/assistant-closed-list-app.test.ts` exit 0 · mac - · dda7c12d6b3c1909eac1088788901558a8112dbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/unit/assistant-closed-list-app.test.ts` exit 0 · mac - · 260904026428562d005ac8ab92a780c2d49459d6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/unit/assistant-closed-list-app.test.ts` exit 0 · mac - · 65d34ff0f7f949e0cb31f083506718c827d328e7
  - evidence: review pass · PR #2552 · - - · f5659598a6a74ae30736beb2457cfe9b9b41bf41
- [ ] Идущий turn на паузе доходит до конца, его не обрывают. Test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/orchestrator-continue.test.ts` exit 0 · mac - · e8ba2c33767a5d54d343653af8d0b8f331597463
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/orchestrator-continue.test.ts` exit 0 · mac - · dda7c12d6b3c1909eac1088788901558a8112dbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/orchestrator-continue.test.ts` exit 0 · mac - · 260904026428562d005ac8ab92a780c2d49459d6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/orchestrator-continue.test.ts` exit 0 · mac - · 65d34ff0f7f949e0cb31f083506718c827d328e7
  - evidence: review pass · PR #2552 · - - · f5659598a6a74ae30736beb2457cfe9b9b41bf41
- [ ] Снятие паузы возвращает всё как было: все три механизма снова стартуют работу. Test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/contract/app-orchestrators-pause.test.ts` exit 0 · mac - · e8ba2c33767a5d54d343653af8d0b8f331597463
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/contract/app-orchestrators-pause.test.ts` exit 0 · mac - · dda7c12d6b3c1909eac1088788901558a8112dbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/contract/app-orchestrators-pause.test.ts` exit 0 · mac - · 260904026428562d005ac8ab92a780c2d49459d6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/orchestrator-continue.test.ts test/unit/assistant-closed-list.test.ts test/contract/app-orchestrators-pause.test.ts` exit 0 · mac - · 65d34ff0f7f949e0cb31f083506718c827d328e7
  - evidence: review pass · PR #2552 · - - · f5659598a6a74ae30736beb2457cfe9b9b41bf41
- [ ] Feature pages трёх механизмов называют паузу Project-а.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · e8ba2c33767a5d54d343653af8d0b8f331597463
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · dda7c12d6b3c1909eac1088788901558a8112dbe
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 260904026428562d005ac8ab92a780c2d49459d6
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 65d34ff0f7f949e0cb31f083506718c827d328e7
  - evidence: review pass · PR #2552 · - - · f5659598a6a74ae30736beb2457cfe9b9b41bf41
- [ ] (вручную) Сделай: в Stable worfy в Project-е с идущим turn-ом нажми паузу Project-а, дождись конца turn-а,
  перезапусти worfy, потом сними паузу → Должно быть: turn дошёл до конца; на паузе ничего нового не стартовало, в том
  числе после перезапуска; после снятия паузы всё работает, как раньше. Кнопка паузы видна и понятна.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47020857980/job/143972397177 · ci - · f5659598a6a74ae30736beb2457cfe9b9b41bf41

## Итог

**Что сделано.** Кнопка в toolbar (`src/renderer/shell/toolbar/ProjectPause.tsx`): значок паузы, на паузе — слово «Paused»
и снятие той же кнопкой. В списке Projects у строки Project-а чип «Paused». Три механизма спрашивают паузу в момент
старта: `continuity.ts` (и по Wave-границе Update), `orchestrator-continue.ts`, `closed-list.ts`. Четвёртый, которого тикет
не назвал, — Run, прерванный перезапуском (`src/main/autopilot/run.ts`): без него «ничего нового не стартует» неверно.

**Решения:**
- **Где хранится.** Файл `pause.json` в папке данных Project-а. Project на паузе, пока файл есть, что бы в нём ни было:
  оборванный, пустой или от более новой версии файл паузу не снимает, в сторону не откладывается и worfy не держит. Любой
  ответ, кроме «файла нет», — пауза и строка в log. Кэша нет, каждый вопрос идёт к диску. Удаление Project-а из списка
  паузу не снимает: папка данных остаётся.
- **Когда проверяется.** В момент старта, не когда поставлен таймер. Продолжение после перезапуска спрашивает дважды: до
  ожидания прежнего процесса (на паузе его не ждут и не останавливают) и сразу перед стартом.
- **Старт, уже начатый к нажатию**, идёт до конца, как идущий turn. Turn и очередь живой Session пауза не трогает.
- **Продолжение после перезапуска.** На паузе — чип «Interrupted by restart» с причиной `the Project is paused` и
  Continue. Снятие решает заново по тем же правилам; час считается до старта worfy, а не до снятия. Где человек уже
  работал, worfy сообщения не шлёт. Запись остаётся в `live-sessions.json` с `paused: true`, второй перезапуск на паузе её
  не теряет. Wave после Update ждёт так же: она записана в `waveHeld` состояния Update, час считается по первому старту.
- **«Человек работал» — по Project-у**, а не по id Session: закрытый и заново открытый Orchestrator остаётся тронутым.
  Отданная тогда же Wave помечена `settled` в `waveHeld`: тот же `restart.json` её при
  следующем старте не вернёт, в счёт двух продолжений за час она не идёт.
- **Прерванный Run, который ждёт Resume или Discard** (`Autopilot.claim` — `cut-off`), держит turn, очередь и Wave
  Orchestrator-а целиком, и при снятии, и при следующем старте; report называет причину. Discard — всё идёт дальше. Resume
  — место Orchestrator-а занимает Run: turn и Wave не продолжаются, report говорит об этом, очередь возвращается
  удержанной после Run-а. Resume, которому отказали, ничего не меняет. «It has worked since» — только когда так и было.
- **Где состояние неясно, worfy сам ничего не шлёт и оставляет то, что есть** (правило круга 3): очередь удержана, запись
  на месте, у Session Node чип с Continue.
- **Очередь Orchestrator-а, в котором работали,** не теряется: ждёт в `live-sessions.json` и при снятии возвращается
  удержанной, с notice. Она ждёт, пока Run этого Project-а идёт, стартует, ждёт или прерван перезапуском, и пока журналы
  Run-ов не прочитаны (`Autopilot.claim`): иначе Run ждал бы занятый Orchestrator без конца. Ждёт и очередь Orchestrator-а,
  которого при снятии продолжить не вышло. Следующая попытка — Resume, Discard или конец Run-а, конец turn-а
  Orchestrator-а или перемена списка Project-ов. Ждёт и очередь при старте, на котором Orchestrator не открылся. У Session Node очередь отдаёт её Continue.
- **Turn человека на паузе и эта очередь — две записи.** Правило часа действует на turn, не на очередь. При старте, если
  turn продолжается, очереди сходятся в одну, удержанную, и сообщение одно.
- **Свой процесс — не «другая программа».** Активный Orchestrator worfy открывает и на паузе, с той же Session; при снятии
  прежним не считается только процесс самой открытой Session: `entrypoint` `sdk-ts` и pid из `Session.pids()`. Тот же id
  в Terminal worfy или pid, которого Session не знает, — отказ: ничего не послано, очередь ждёт.
- **Auto-continue.** Сработавшее ожидание держится, снятие шлёт продолжение один раз при тех же условиях. Обратный отсчёт
  говорит `held while the Project is paused`.
- **Assistant.** Отказ `paused` для worfy и Assistant-а — и для Wake the Orchestrator, и для Continue the Session.
- **Рукой — можно:** сообщение, Continue, Retry now, Wake по нажатию, Start Autopilot.
- **Autopilot.** Идущий Run пауза не трогает: у него свой Stop, и его следующие Wave идут. Прерванный перезапуском Run
  ждёт снятия (Resume и Discard работают); второй перезапуск больше чем через час — ждёт Resume по своему правилу.
- **Schedules.** Запуска по расписанию в коде ещё нет. По spec у Schedule своя пауза (Q17). Пауза Project-а сегодня их не
  останавливает и spec не противоречит; надо ли Schedule-у её спрашивать — решение Ticket-а, который сделает запуск.
- **Update.** После перезапуска Stable Update пауза действует как после любого: файл читается с диска.
- **Окна и Linked machine.** Состояние идёт с `projects.changed` во все окна. `projects.pause` — канал `project`/`write`:
  с полным доступом Linked machine ставит и снимает паузу, только для чтения — видит её, кнопка неактивна. Старая версия
  на той стороне отвечает отказом — toast.
- **Чип в карточке Project-а** — только знак, слово в tooltip и доступном имени: со словом имя Project-а рядом с длинной
  веткой сжималось до нуля.
- **Не закрыто, low.** Запись, которой правила отказали при старте, и запись, до которой старт ещё не дошёл, второй
  перезапуск на паузе теряет, как терял и раньше. Пометить их `paused` нельзя: они вышли бы из правила часа.

**Вне списка «Где в коде»** (без этого паузу не нажать и не прочитать): `pause.ts`, `projects/store.ts`, IPC Projects,
`app-orchestrators.ts`, `node-sessions.ts`, `autopilot/run.ts` и `ipc/autopilot.ts`, `assistant/actions/app.ts`,
`assistant/window/view.ts`, renderer (кнопка, чип, отсчёт, CSS). Из feature pages, кроме названных, — `projects.md`
(раздел о паузе), `orchestrator-modes.md`, `autopilot-faults.md`, `app-shell.md`, `storage-and-diagnostics.md`: они описывают то,
что изменилось. Auto-continue описан в `orchestrator-modes.md`. Переводы — по общему правилу, не здесь. Опись файлов данных в
ADR-0005 не правилась: ADR меняет не Ticket.

Проверки, круг 1 (commit e8ba2c337):
- красный test сначала: `node scripts/vitest-electron.mjs test/unit/assistant-closed-list.test.ts
  test/contract/orchestrator-continue.test.ts test/contract/continuity.test.ts` — exit 1, 18 failed; в каждом из трёх
  механизмов старт проходил на паузе;
- затронутые модули: 28 contract-файлов — exit 0 (665 passed, 1 skipped); 29 unit-файлов — exit 0 (759 passed); десять
  файлов с test-ами паузы ещё раз на этом commit-е — exit 0 (259 passed);
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0;
- мутанты своего кода, 10: вторая проверка паузы в `continuity.ts`, первая проверка, `record.paused` в правиле часа, `untouched` при
  снятии, проверка в `ready`, проверка в `pauseChanged`, `by !== 'user'` в `closed-list.ts`, удержанные записи в
  `live-sessions.ts`, проверки в `run.ts` (старт и снятие) — все красные. Одиннадцатый, «файл нельзя посмотреть» в `pause.ts`,
  сначала был зелёным: добавлен test, теперь красный.

После review, круг 2 (commit dda7c12d6):
- новые test-ы на коде до правок: 8 файлов — exit 1, 20 failed (по каждому из шести дефектов есть красный); с правками —
  exit 0;
- затронутые модули: 56 contract-файлов — exit 0 (1138 passed, 2 skipped); 106 unit-файлов — exit 0 (2863 passed, 1 skipped);
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, `node scripts/check-feature-docs.mjs` — exit 0;
- мутанты, 35: свой процесс (3), `worked`/Run/`keepsRestart`/id Session/`release` в `app-orchestrators.ts`, отправка в
  тронутую Session, возврат очереди (9), `waveHeld` (6), причина на чипе, `release` при `PAUSED_REASON` и `hold`,
  `ipc/autopilot.ts` (2), `assistant/actions/app.ts` (2), `ContinueCountdown`, `startedAt`, `cut.paused` (2) — все красные.

После review, круг 3 (commit 260904026):
- новые test-ы на коде до правок: 6 файлов — exit 1, 30 failed; 14 из них — test-ы `app-orchestrators-pause`, которым на
  том коде не хватало `Session.pids`, их дефекты подтверждают мутанты; с правками — exit 0;
- затронутые модули: 57 contract-файлов — exit 0 (1189 passed, 2 skipped); 126 unit-файлов — exit 0 (3179 passed, 1 skipped);
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, `node scripts/check-feature-docs.mjs` — exit 0;
- мутанты, 38 (Run 19, свой процесс 4, Wave 5, две записи 4, сорвавшееся продолжение 1, low 5): все красные. Один —
  «Run не спрошен в `untouched`» — сначала был зелёным: для записи его повторяла проверка перед стартом, а удержанная
  Wave ушла бы в Session Run-а. Добавлены проверка Wave и test.

После review, круг 4 (commit 65d34ff0f):
- новые test-ы на коде до правок (e991c034d): 5 файлов — exit 1, 26 failed, 89 passed; с правками — exit 0. Один из 26,
  «a Run cut off does not hold a Session Node», был красным из-за неполной подготовки; его место подтверждает мутант;
- затронутые модули: 56 contract-файлов — exit 0 (1153 passed, 1 skipped); 77 unit-файлов — exit 0 (1617 passed);
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, `node scripts/check-feature-docs.mjs` — exit 0;
- мутанты, 25 (`claim` 5, снятие 10, Wave 4, старт 2, открытие не вышло 2, `ipc/autopilot.ts` 2): все красные. Один — «очередь
  оставлена дважды» — сначала был зелёным: добавлен test.

Не проверено: вид кнопки в приложении в обеих темах и e2e (локально не запускались), ручной пункт, `pnpm test` целиком
(его гонит CI).
