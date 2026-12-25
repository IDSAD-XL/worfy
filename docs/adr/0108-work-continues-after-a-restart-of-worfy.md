# 0108 — Работа продолжается после перезапуска worfy: Run и Session идут дальше с того же места
Дата: 2026-11-18. Статус: принят.

**Контекст.** До Epic-а `worfy-continuity` выход из worfy останавливал каждый Run с `app-quit`, обрывал turn-ы Session-ов
и терял очереди сообщений. Update ждал, пока ничего не работает, поэтому ночной Run держал его до утра. После перезапуска
человек сам искал, что было в работе, и продолжал Ticket-ы руками. `resumable` жил только в памяти main (ADR-0050), а
состояние Session — только в памяти (ADR-0010). Владелец не ответил на вопросы spec-а: каждый решён рекомендованным
вариантом (а) по его указанию «сразу запускай» 2026-11-17, с пометкой «подтвердить»
(`.scratch/worfy-continuity/spec.md`, «Вопросы владельцу», Q1–Q5).

**Решение.**

1. **Выход приостанавливает, а не останавливает (Ticket 04).** Один координатор выхода (`src/main/quit-grace.ts`) ведёт
   выход из приложения, Restart now у Update и выключение системы. Он приостанавливает каждый Run, держит очереди
   Session-ов и ждёт внешние вызовы без результата — `git push`, `gh pr merge`, вызов MCP server-а, Subagent — не дольше
   60 секунд, с окном **Quitting worfy** и кнопкой **Quit now** (Q2 (а)). Вызовы Subagent-ов он читает из их транскриптов
   (Ticket 07). Затем turn-ы останавливаются по ADR-0064 (interrupt, 7,5 с, SIGKILL, ещё 2 с), и каждый Run пишет
   `run-suspended`. Выключение системы не ждёт: записи пишутся сразу.
2. **Journal Run-а — его checkpoint (Ticket 02).** Всё, что нужно перезапуску, читается из строк journal-а
   (`src/shared/autopilot/checkpoint.ts`): очередь Epic-ов, Wave и её Ticket-ы в работе, открытый Wait с его концом,
   счёт повторов и продолжений, `resumable`. Две новые строки: `run-suspended {cause: quit | update | shutdown, wave,
   tickets, wait}` и `run-continued {after: quit | update | shutdown | crash}`. Имя `resumed` уже занято концом Wait-а,
   поэтому имя другое. Run оборван, если последняя строка — `run-suspended` или `run-stopped` нет вовсе.
   `run-stopped` с `app-quit` новый выход не пишет; причина остаётся для старых journal-ов.
3. **Запись живых Session-ов (Ticket 03).** `live-sessions.json` в подпапке Project-а (папка данных worfy, ADR-0005)
   называет Session-ы, у которых идёт turn или есть очередь: Vendor и id session или thread, состояние, тексты очереди,
   удержана ли очередь, Run-владелец, время последнего события и автоматические продолжения за час. Файл с `version`,
   main пишет его атомарно на каждое изменение. Выход останавливает запись раньше, чем закрываются Session-ы, поэтому
   после выхода, Update или падения файл называет оборванные Session-ы. Binding в файл не копируется: он читается
   заново из транскриптов (ADR-0002).
4. **Правило часа и cap 2 (Q3 (а)).** Оборванный Run или Session продолжается сам, только если обрыв был не больше часа
   назад и за последний час он сам продолжался меньше двух раз. Run считает по строкам `run-continued`, Session — по
   своей записи в `live-sessions.json`. Иначе работа ждёт человека: у Run-а — строка `cut off by restart · 14:05` с
   **Resume** и **Discard**, у Session Node — chip **Interrupted by restart** с **Continue**. Cap не даёт продолжению,
   которое роняет приложение, зациклиться.
5. **Продолжение Session (Ticket 05).** Session получает одно сообщение: worfy перезапустился и оборвал её turn, какие
   Subagent-ы стали Interrupted и их Ticket-ы, проверь, что сделала каждая команда, прежде чем повторять её. Исходное
   сообщение снова не уходит, очередь возвращается как была. Session, которой владеет Run, оставлена Run-у. Перед
   продолжением worfy ждёт, затем убивает прежний процесс Claude Code, оставшийся от умершего worfy.
6. **Продолжение Run-а (Ticket 06).** Тот же Run идёт дальше под тем же id и в том же journal-е. Открытый Wait идёт до
   своего конца; иначе сразу уходит следующая Wave, в которой Ticket-ы оборванной Wave в работе идут как возобновлённые;
   команда оборванной Wave снова не уходит, номер новой Wave следует за оборванной. Пока оборванный Run ждёт Resume или
   Discard, старт любого Run-а в Project-е отклоняется, а кнопка Autopilot его Epic-а неактивна. Строка с Resume и
   Discard стоит только в рамке Epic-а этого Run-а (`src/renderer/canvas/actions/AutopilotAction.tsx`). Discard пишет
   `run-stopped` с новой причиной `discarded`, и Ticket-ы его Wave в работе становятся `resumable`, как после Force stop.
   На Linked machine Resume, Discard и Checked, include требуют Full access (ADR-0066).
7. **Unknown side effects ждут человека (Q4 (а); Ticket-ы 16 и 07).** Ticket, у implementer-а которого внешний вызов
   без результата, в продолженную Wave не идёт: он остаётся в `claimed`, получает метку **unknown side effects** с
   tooltip-ом о вызове и toast с **Checked, include**. Метка — строка journal-а `unknown-side-effects {ticket, actions}`,
   снимает её `side-effects-checked`. Метки живут в journal-е, поэтому переживают перезапуск и переходят к следующему
   Run-у того же Epic-а. Вызов без результата у самого Orchestrator-а или у Subagent-а, не привязанного ни к одному
   Ticket-у, удерживает все Ticket-ы Wave. Discard сначала читает вызовы оборванной Wave и помечает удержанные
   Ticket-ы до `run-stopped`.
   worfy не сверяет git и GitHub сам: включить Ticket — всегда решение человека. Читаются только транскрипты Claude
   Code: на Orchestrator-е Codex ни один Ticket не удерживается. Новый Recovery invariant I10: Ticket, помеченный
   `unknown-side-effects`, не входит ни в одну более позднюю `wave-started` до своего `side-effects-checked`.
8. **Update во время работы (Q1 (а); Ticket 08).** "Restart now" предлагается всегда, и во время работы тоже, рядом с
   "Restart when idle". Нажатие — согласие на 60 секунд ожидания при выходе и на приостановку Run-ов. Run в Wait-е Limits,
   budget или Start window не считается работой и не держит "Restart when idle": перезапуск приостанавливает его, и
   после старта он ждёт дальше. Причина перезапуска уходит в `update/restart.json`, поэтому `run-continued` и строка в
   Session view называют `update`, а не `crash`.
9. **Wait `restart` в Run history и Work track (Ticket 09).** Продолженный Run — один Run с Wait-ом `restart (<cause>)` от
   `run-suspended` (после падения — от последней строки перед ним) до `run-continued`.
10. **Compaction (Ticket-ы 10–12).** Hook `PreCompact` даёт модели summary инструкции `harness/hooks/rules/compaction.md`,
    а hook `SessionStart` с источником `compact` (`after-compact.mjs`) возвращает агенту состояние работы из файлов. Epic
    знает только Orchestrator, которого Autopilot запускает без человека: при старте Run-а и для новой session перед
    каждой Wave он получает `WORFY_EPIC` в окружении и строку system prompt с именем Epic-а. Orchestrator, открытый
    человеком, или «Run wave», отправленный в него руками, своего Epic-а не несёт: окружение процесса задано при старте,
    и worfy не перезапускает Orchestrator ради переменной; там Harness берёт Epic ветки checkout-а. На Codex worfy задаёт
    thread-у `compact_prompt` — полный prompt с теми же правилами; он заменяет `compact_prompt` из config.toml
    пользователя для thread-ов, которые запускает worfy.
11. **ADR-0010 сверен.** Его фраза «Состояние Session живёт только в памяти» больше не верна: `live-sessions.json`
    хранит состояние и очередь живых Session-ов в папке данных. В ADR-0010 дописан Amendment. Его решение о Layout
    остаётся в силе: `data` Node-а `orchestrator` по-прежнему несёт только `sessionId`, `costUsd` и `vendor`.
12. **Daemon — вне решения (Q5 (а)).** Процесс, который держит Session-ы живыми без worfy, решается после замеров этого
    Epic-а: сколько работы ещё теряется на перезапуске.

**Последствия.**

- Выход и Restart now во время работы могут длиться до 60 секунд дольше; Quit now их обрывает.
- Run, оборванный больше часа назад или в третий раз за час, ждёт человека, и пока он ждёт, другой Run в Project-е не
  стартует.
- Ticket с unknown side effects ждёт человека, даже если вызов на самом деле не выполнился. Автоматическую сверку git и
  GitHub (Q4 (б)) стоит делать, когда станет видно, как часто встаёт метка.
- Lock-и оборванной Wave worfy не снимает: lock worktree — рекомендательный и лежит под `~/.claude`, куда worfy не
  пишет (ADR-0005); e2e lock старше 30 минут перехватывает следующий запуск.
- Сборка старше этого решения читает `run-suspended` и `run-continued` как незнакомые строки и пропускает их.
- Известное ограничение (Ticket 12): в очереди Epic-ов первая Wave следующего Epic-а может уйти в Session прежнего
  Epic-а, когда Orchestrator не свободен для новой session; после compaction Harness тогда возвращает состояние
  прежнего Epic-а, пока Run не начнёт новую session.

Источник: spec `.scratch/worfy-continuity/spec.md`; Ticket-ы 02–12 и 16 Epic-а `worfy-continuity`; страницы
`docs/features/autopilot-faults.md`, `docs/features/sessions.md`, `docs/features/updates.md`,
`docs/features/storage-and-diagnostics.md`, `docs/features/flight-recorder.md`, `docs/features/skills-agents-and-hooks.md`.

## Considered Options

- **Продолжение с правилом часа и cap 2, unknown side effects ждут человека** (выбрано, Q1–Q5 (а)).
- **Всегда по кнопке (Q3 (б)).** Отвергнуто: Update и выход — это минуты, и ночной Run стоял бы до утра.
- **Всегда само (Q3 (в)).** Отвергнуто: продолжение, которое роняет приложение, зациклилось бы, а работа, оборванная
  давно, могла уже уйти дальше руками.
- **Выходить сразу, как раньше (Q2 (б)).** Отвергнуто: обрыв посреди `git push` или `gh pr merge` — ровно то, что потом
  проверяют руками.
- **Продолженная Wave сама сверяет git и GitHub и включает Ticket (Q4 (б)).** Отложено: ещё одна проверка, которая может
  ошибиться в обе стороны.
- **Update во время работы — только "Restart when idle" (Q1 (б)).** Отвергнуто: решение 7 worfy-update принято, когда
  работа после перезапуска терялась.
- **Daemon, который держит Session-ы (Q5 (б)).** Отложено: у похожих продуктов daemon — главный источник жалоб, а
  продолжение может закрыть большую часть потерь без него.
- **Отдельное хранилище состояния Run-а рядом с journal-ом.** Отвергнуто: journal уже единственная запись, которая
  переживает приложение; второй источник мог бы с ним разойтись.

## Amendments

- **2026-11-29 — перезапуск на границе Wave** (`worfy-dev-speed` 07). Новая настройка «Install updates at a Wave
  boundary» (`installAtWaveBoundary` в `app-settings.json`, по умолчанию выключена) — согласие владельца на перезапуск в
  Update без нажатия. Включена и сборка готова: Orchestrator каждого Project-а с Epic-ом в работе, которого не держит
  Run, один раз на Update получает «Update <version> is ready: finish this Wave, start no new one»; дальше — прежний
  «Restart when idle», с пределом 3 h от сообщения (потом toast владельцу, перезапуска нет); неудачная установка этой
  сборки ожидание кончает сразу. Конец ожидания снимает только wish, который попросило оно само, — не «Restart when idle»
  владельца. `restart.json` любой установки этой сборки во время ожидания («Restart now» тоже) несёт `waveBoundary` —
  Project-ы и их Epic-и. После старта Orchestrator каждого из них получает «worfy
  updated to <version>; continue <epic>» с текстом `wave-brief` своего Epic-а и строку `notice`, даже если до
  перезапуска простаивал, — это расширяет пункт о продолжении Session-ов: раньше продолжалась только Session, оборванная в
  ходе или с очередью. Правило часа (от `at` перезапуска) и cap 2 в час — те же; счёт таких продолжений лежит в
  `update/state.json` (`waveContinued`), потому что у простаивавшего Orchestrator-а нет записи в `live-sessions.json`.
  Autopilot Run на границе Wave не меняется. Код: `src/main/update/wave-boundary.ts`, `src/main/agent/continuity.ts`.
- **2026-12-05 — scheduled run после перезапуска** (`worfy-schedules` 16, PR #2704). Session, которую ведёт scheduled run
  (ADR-0118), записи в `live-sessions.json` не получает: ни помеченная run-ом, ни unattended Session на Session Node до
  пометки. Её запись — строка истории run-а в папке данных (`schedules/runs/<id>.json`): `lastEventAt` — время
  последнего события Session (не чаще раза в 30 секунд), `continuedAt` — её продолжения за последний час для cap 2,
  `sessionId` — id от Vendor-а. Обычный выход, Restart now у Update и падение оставляют строку без исхода до следующего
  старта: закрытие или сбой Session, пока worfy уходит, run не заканчивает. На старте планировщик продолжает такой run
  unattended, с заново открытой политикой run-а, если его 2 часа от первого старта не кончились, Project не на паузе и
  прошли проверки пунктов 4, 5 и 7 этого ADR (правило часа и cap 2, прежний процесс, unknown side effects) — те же
  функции, что у Session человека; иначе исход Interrupted с уведомлением. Код: `src/main/schedules/scheduler.ts`,
  `src/main/schedules/run.ts`, `src/main/agent/continuity.ts` (`runRestartChecks`), `src/main/agent/live-sessions.ts`.
- **2026-12-09 — аккаунт Session в записях** (`worfy-accounts` 06,
  [ADR-0125](0125-session-keeps-its-vendor-account.md)). Пункт 11 уточнён: `data` Node-а `orchestrator` несёт ещё
  `account` и `signInFingerprint` — ключи Vendor account его Session, как `vendor`, не её состояние. Запись в
  `live-sessions.json` и строка scheduled run получают те же необязательные поля. Продолжение после перезапуска идёт под
  аккаунтом из записи Session: он в `SessionLaunch.account` и доходит до каждого процесса Session. Scheduled run, чей
  аккаунт не совпал с аккаунтом Project-а, не продолжается (отказ Resume `account`) и получает исход Interrupted.
- **2026-12-23 — Run, который остановил человек, не продолжается** (`worfy-polish` 315). Пункт 6 уточнён: Run с
  `run-stopping` или `run-stopped` в журнале после перезапуска дальше не идёт. Есть `run-stopping` и нет `run-stopped` (crash
  или выход прежней сборки, которая писала `run-suspended`) — старт приложения дописывает `run-stopped` с причиной этой
  строки и с `cutAt`, временем последней строки до обрыва: в нём Run history кончает Run. Правило часа, cap 2, пауза
  Project-а и лимит Run-ов на это не влияют, решать человеку нечего; не удалось записать — Run остаётся оборванным с
  ошибкой, следующий старт пробует снова. `run-continued` снимает прежний `run-stopping`: Run, который прежняя сборка всё же
  продолжила, считается идущим. Ещё два уточнения того же пункта: правки очереди, которые ждали конца Wave, переживают
  перезапуск ([ADR-0100](0100-run-epic-queue.md)), а ожидание Limits идёт дальше целиком, с keep-awake дальнего ожидания и с
  выключателем Auto-continue. Сторона Stop — [ADR-0051](0051-autopilot-graceful-stop-force-stop-in-menu.md). Код:
  `src/shared/autopilot/checkpoint.ts`, `src/main/autopilot/run.ts` (`endAsked`, `endStopped`).
- **2026-12-23 — Stop во время отказа в продолжении** (`worfy-polish` 323). Пункт 6 уточнён: Stop, Force stop или Cancel,
  нажатые, пока отказ ещё не кончился, сразу пишут `run-stopped` с причиной клика. Run окончен, оборванным он не
  становится, Resume и Discard не предлагаются. Если клик пришёл раньше строки `continue-refused`, её в журнале нет.
  Ticket-ы оборванной Wave берёт следующий Run, который начнёт человек, как после Force stop: их implementer-ы погибли с
  перезапуском. Так с любым концом продолженного Run-а, пока он не отправил новой Wave; `run-stopped` называет эти
  Ticket-ы. Не отдаются помеченные «Unknown side effects» и Wave, посреди которой человек нажал Stop перед crash-ем.
  Отказ без клика прежний: Run остаётся оборванным, решает человек. Код: `src/main/autopilot/run.ts` (`endRefused`).
- **2026-12-24 — run, который закончился, после старта не продолжается** (`worfy-polish` 396). Уточнение к записи от
  2026-12-05. Чем run закончился, пишется на его строку сразу (`closing`: время и исход), до выхода процесса Session, уборки
  git и черновиков review. Если worfy ушёл между этой записью и последней, следующий старт Session не продолжает и
  Interrupted не ставит, даже если Session ещё закрывалась: он доделывает уборку и ставит известный исход. Run, у которого
  вышли 2 часа и turn которого прерывался в момент выхода, — Timed out. Перед уборкой worktree старт ждёт прежний процесс
  Session так же, как в пункте 5, но не в очереди планировщика, и смотрит, пока не останется ни одного; если процесс
  остался или в worktree работает Session, worktree не удаляется. Так на Claude Code: прежний процесс Codex worfy не ищет,
  его app-server не записан нигде, и для run-а на Codex worfy смотрит только на открытые в нём самом Session. Код:
  `src/main/schedules/run.ts` (`closing`, `putAway`, `worktreeInUse`), `src/main/schedules/scheduler.ts` (`putAway`),
  `src/main/agent/continuity.ts` (`allPreviousGone`).
- **2026-12-24 — выход в 2 минуты ожидания** (`worfy-polish` 403). Уточнение к записи выше. Run, у которого кончились и
  последний ход, и последняя фоновая задача и который только ждал хода после неё (ADR-0118, запись о 316), при выходе
  worfy считается законченным: на строку пишется `closing` с исходом последнего хода, и следующий старт Session не
  продолжает. Сообщение человека, которое в этот момент стоит в очереди, даёт Needs you. Задача ещё шла, её завершил
  сам выход или ход уже начался — это работа под обрывом, правило прежнее. После crash-а в эти 2 минуты run тоже
  продолжается по прежнему правилу. Код: `src/main/schedules/run.ts` (`cutOff`, `tasksKilled`).
- 2026-12-25 — Время обрыва после crash-а — более позднее из двух: последняя строка журнала и отметка «Run жив» в файле
  `<run>.alive` рядом с ним (`worfy-polish` 444). В ожидании budget, Start window или Limits Run часами не пишет ни строки,
  и правило часа считало живой Run давно оборванным. Само правило часа не меняется. Пока компьютер спит, отметка не
  пишется: обрыв во сне датируется временем до сна. Для `run-suspended` и `continue-refused` время по-прежнему их собственное.
  Незаконченные внешние вызовы оборванной Wave и выхода ищутся и у агентов workflow-скриптов
  (`<session>/subagents/workflows/<runId>/`, ADR-0035).
- **2026-12-25 — перезапуск ради Update хранит ожидание Limits, а Orchestrator без перезапуска идёт дальше** (`worfy-polish`
  447). Пункт 4 и запись от 2026-11-29 уточнены. Перезапуск, который worfy делает сам ради Update или roll back («Restart
  now» тоже), сохраняет ожидание Limits, начатое Auto-continue у Orchestrator-а: выход пишет его в `update/state.json`
  (`limitsWaits`), следующий старт берёт один раз и взводит снова без вопроса, если от выхода прошло меньше часа. В
  Project-е на паузе он ждёт её снятия: до него Orchestrator не открывается и прежний процесс не ищется. Выход человеком
  ожидание отменяет; ожидание повтора после API error не сохраняется. Orchestrator, которому сказали закончить Wave,
  продолжает Epic и тогда, когда перезапуска нет: одно сообщение «worfy was not updated to <version>; continue <epic>» с
  `wave-brief` приходит после неудачной установки, после падения сборки, которая вытеснила объявленную, когда сборку
  отложили перед установкой и когда выключили настройку. Если отложенная сборка и есть запущенная копия (её установили
  руками), текст другой: «worfy updated to <version>; continue <epic>». Сборку, установка которой не удалась, worfy сам
  повторно не ставит, в том числе когда helper не оставил результата; после выключенной и снова включённой настройки
  ожидание готовой сборки начинается заново. Если настройку выключили, когда worfy уже выходит ради перезапуска, Wave
  никто не отпускает: решает следующий старт. Когда перезапуска нет, предел — 3 h
  самого ожидания от сообщения о границе Wave: позже не уходит ничего, и при следующем старте тоже (`until` в `waveHeld`; продолжение, которое держит пауза, срока не имеет), запись снимается, — иначе worfy, закрытый на
  несколько дней, сам начал бы Wave. Час здесь мал: Wave часто идёт дольше. После неудачной установки действует прежнее
  правило часа от `at` перезапуска. Cap 2 в час прежний, но продолжение, которое не ушло,
  не считается. Если до снятия паузы готов следующий Update, сообщение не уходит, и Project ждёт перезапуска вместе с ним.
  Код: `src/main/update/limits-waits.ts`, `src/main/update/wave-boundary.ts` (`letGo`), `src/main/update/restart.ts`
  (`settleLastRestart`), `src/main/agent/continuity.ts` (`goOn`), `src/main/agent/app-orchestrators.ts`.
- **2026-12-25 — что занимает место Wave, которая ждёт** (`worfy-polish` 462). Уточнение к записи о 447. Продолжение
  Epic-а, которое держит пауза, снимает только чужая работа в Orchestrator-е: сообщение человека, в том числе очередь,
  отпущенная кнопкой «Send queued», и Autopilot Run. Своё слово worfy места Wave не занимает: сообщение об оборванном
  ходе, очередь, возвращённая вслед за ним, «continue» от Auto-continue, просьба сохранить `docs/product` или правки обзора
  Epic-а. Поэтому «continue <epic>» переживает паузу,
  нажатую сразу после них, и падение worfy до отправки: его шлёт следующее снятие паузы или следующий старт. Исключение —
  сообщение о границе Wave от более нового Update: после него Orchestrator новую Wave не начинает, и Epic продолжит
  перезапуск в этот Update. Чужое сообщение, которое ещё ждёт в очереди, Wave держит: Epic не уходит, пока оно там.
  Ушло — Wave снята; человек убрал его из очереди — Epic идёт дальше. Пока оно ждёт, Wave в файле помечена снятой: после
  перезапуска возвращённая очередь не отличает его от остальных, и Epic пошёл бы против человека. Чат говорит об этом один
  раз на Wave. Сообщение, которое уже стояло в удержанной очереди, когда Update отпустил Wave, или вернулось после
  перезапуска, ответом на неё не считается и её не держит; если при удержанной очереди идёт ход, «continue <epic>» ждёт его
  конца, иначе оно осталось бы лежать за этим сообщением. Чьё сообщение, говорит
  сама Session (`own` в событии `prompt`), а не его текст: Masking текст
  меняет, а человек может набрать те же слова. Версию Update-а поэтому тоже несёт поле (`update`). Просьба о сохранении
  помечена не `own`, а `beside`: сообщение `own`, ход которого не начался, при выходе worfy теряется, а её никто не повторит. Ожидание Limits после Update начинается снова и тогда, когда
  Orchestrator-у вернули удержанную очередь: она ничего не отправляет. Код: `src/main/agent/session.ts` (`deliver`),
  `src/main/agent/queue.ts` (`promptMarks`), `src/main/agent/continuity.ts` (`deliverRestart`, `queueChanged`),
  `src/main/agent/app-orchestrators.ts` (`carriesOn`, `stood`).
