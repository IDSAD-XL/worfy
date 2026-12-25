# 443 — Session: сообщение не теряется при Restart, Start now и Force stop, а Interrupt действует и во время старта

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Branch: worfy-polish/443
Blocked by: 427
Source: глубокий review ядра Session (Opus, Fable) и scan composer, 2026-12-25; пункт 1 показан красным test-ом на ee1f15a52, 2 и 3 чтением кода

Кто: агент. Глубина review — `high`: очередь сообщений.

## Что происходит и что делаем

Сначала покажи пункты 2 и 3 красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Interrupt, пока процесс агента ещё стартует, ничего не делает, и агент потом выполняет текст (`src/main/agent/session.ts:670-672`: без `handle` false; `SessionView.tsx:393-398` ответа не показывает; `src/main/ipc/agent.ts:465` всё равно пишет «interrupted the turn»). Делать то же, что `stopNow()`: вернуть ждущие сообщения, поставить очередь на паузу, состояние `starting` (`:740`), ответить true. Если прервать нечего, человек это видит, а запись «interrupted» не появляется.
2. Человек нажал Restart, и пока прерванный ход кончается, отправил сообщение: `next()` отдаёт его старому процессу (`:1324-1328`, `:1605-1606`), оно возвращается как held и ждёт «Send queued», а в чате стоит как отправленное. `mcp-servers.md:67` обещает новый процесс. `restartProcess` держит тот же признак `stopping`, что `stopNow` (`:744-749`); если процесс остался из-за фоновой задачи, очередь идёт дальше. Сообщение, которое лежало в очереди до Restart, ведёт себя, как сейчас. Поправь `sessions.md:304-305`, если фраза станет неверной.
3. Сообщение, отданное процессу до начала хода (`Run.given`), пропадает при Start now и Force stop: `halt()` (`:710`) и `handOverQueue()` (`:643`) берут только `waiting`. `sessions.md:305-306` обещает, что оно стоит в Session, которую получает человек. Возвращать и сообщения человека из `given`, как `returnUnbegun`; то, что worfy сам отправил (Wave, continue), не возвращается, как сейчас.

Одно сообщение никогда не отправляется дважды.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления, и test на «ровно один раз» для каждого из трёх путей, на Claude Code и на Codex.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 8 test files with new cases exit 0; test/contract/session-message-between-processes.test.ts was red on the unchanged code for each item, on both Vendors · mac - · 3c13dff7b1fd1f00a68828d40a4c2cfc344a911e
- [x] Прежние test-ы Session, очереди, Orchestrator-а и Autopilot-а зелёные, mutant-ы красные. `docs/features/sessions.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 35 test files of Session, queue, Orchestrator and Autopilot exit 0; 23 mutants of the new rules red; docs/features/sessions.md read against the code · mac - · 3c13dff7b1fd1f00a68828d40a4c2cfc344a911e
  - evidence: test-run pass · after review: `node scripts/vitest-electron.mjs` over 18 neighbouring test files exit 0, the changed file with `--repeats 9` exit 0; 9 mutants of the order and of the held hand over red · mac - · fd3d198a4876cf55f06e09a4e3714c443c04f435
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3450 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/agent/session.ts`, `queue.ts`, `orchestrator.ts`, `src/main/ipc/agent.ts`, `src/renderer/session/SessionView.tsx`
- test пункта 1: `scans/composer/scan-composer-interrupt.test.ts`

## Итог

Все три пункта подтвердились красными test-ами, на Claude Code и на Codex; исправлены все три.

- **Interrupt во время старта.** Сообщение возвращается в очередь и держится, Session снова `starting`, ответ true. В chat видно, что ход прерван: `result` выдаёт сама worfy, потому что агента, который его выдал бы, ещё нет. На этот `result` смотрит и run Schedule-а: он заканчивается с «its turn was interrupted», а не ждёт до своего лимита.
- **Порядок (нашёл review).** Два Interrupt-а за один старт держат сообщения в том порядке, в котором их послали; то же при остановке Agent review, Start now и Force stop.
- **Прерывать нечего.** Main отвечает false и не пишет «interrupted the turn». Человек видит «Nothing to interrupt: no turn runs any more»: toast в Session, строка в Node и в строке «No sign of life».
- **Сообщение во время Restart.** Уходит новому процессу, один раз. Если процесс остался из-за фоновой задачи, сообщение идёт в нём дальше. То, что лежало в очереди до Restart, держится, как раньше; новое сообщение встаёт за ним. Сообщение, посланное уже во время старта нового процесса, идёт после тех, что ждут.
- **Start now и Force stop.** Сообщение человека, на которое процесс не начал ход, стоит held в Session, которую человек получает. Сообщение самой worfy не возвращается. Возвращает только остановленная Session (`halt()`): процесс Session, которую run Schedule-а отдаёт человеку, живёт дальше и может начать этот ход сам, и второй раз сообщение посылать нельзя.

Что стоит знать:

- `result` без стоимости раньше сбил бы счёт денег Orchestrator-а: следующий `result` добавил бы всю сумму беседы ещё раз. `CostCounter` теперь на нуле держит прежний итог.
- Не проверено, вне причины этого ticket-а: у настоящего Claude Code `handle` появляется раньше, чем процесс готов. Interrupt в эти секунды идёт в SDK, как и раньше; снимет ли он сообщение, которое процесс ещё не начал, fake agent не показывает.

Проверено: test-ы и mutant-ы в строках evidence; `pnpm typecheck`, `eslint` изменённых файлов — exit 0. gate fast не запускался: полный run делает CI. Не проверено: e2e, окно приложения, настоящие Claude Code и Codex, Windows.
