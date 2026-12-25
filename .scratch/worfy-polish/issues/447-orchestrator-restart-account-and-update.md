# 447 — Orchestrator после перезапуска, смены аккаунта и Update продолжает своё, а не чужое

Type: task
Status: claimed 2026-12-25T04:44Z
Branch: worfy-polish/447
Blocked by: —
Source: глубокий review Orchestrator-а и перезапусков (Opus, Fable; пункт 1 нашли обе), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: перезапуск и аккаунты.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Orchestrator неактивного Project-а оборван посреди хода, у Project-а сменили Vendor или аккаунт. После перезапуска worfy шлёт «продолжай» и сообщения очереди в новую пустую беседу. `continuity.ts:855`, `:909`, `:987-1000`: вопрос `replaced` задаётся до открытия, а закрытый Orchestrator отвечает «нет» (`app-orchestrators.ts:600-603`). После открытия сверить беседу с записью: другая — текст не слать, очередь отдать held с `REPLACED_REASON`. То же после снятия паузы (`lifted`, `untouched` `:571-578`).
2. «Stop Sessions and change» закрывает Orchestrator, а через 30 секунд он стартует сам под прежним аккаунтом: `close()` сначала сообщает о пустом списке задач, и таймер возврата (`orchestrator.ts:264`, `:1040`, `:1143`) остаётся. На `closed` снимать таймер и `wanted`.
3. Сообщение worfy «Update X is ready: finish this Wave…» стояло в очереди, человек нажал «Restart now»: после установки оно уходит Orchestrator-у, Epic стоит (`queue.ts:47-49`, `live-sessions.ts:513`, `continuity.ts:242-252`). После установки этого Update такое сообщение выбрасывается, а «continue <epic>» приходит, если Wave этого ждал. Прочие own-сообщения остаются, как закреплено в `live-sessions.test.ts:186-199`.
4. Установка на границе Wave не удалась: Orchestrator, которому обещали «continue» после перезапуска, не получает ничего (`wave-boundary.ts:165-171`, `:317`). Он получает одно сообщение, что worfy не обновлён, и продолжает Epic. Повторной попытки установки нет, как решено.
   Дополнение Orchestrator-а, 2026-12-25: второй вход в ту же беду. Build X готов, о нём сказали, в main приходит Y, worfy сам собирает Y и убирает X, `look()` видит `ready === null` и снимает и таймер 3 часов (`wave-boundary.ts:159-163`, `:265-270`). Build Y падает: перезапуска нет, «continue <epic>» нет, Epic-и стоят. Когда сборка, вытеснившая объявленный Update, кончилась `failed`, каждый Project, которому сказали, получает один раз то же сообщение, а запись очищается. Пока Y собирается, ничего не уходит; готовый Y идёт обычным путём.
5. `rate_limit_event` Session пишется в Limits аккаунта, который Project называет сейчас, а не того, под которым Session запущена (`limits.ts:486-488`, `project-limits.ts:98-101`). Аккаунт запуска едет в запросе.
6. «Restart when idle» и перезапуск на границе Wave теряют ожидание Auto-continue до сброса Limits (`update/idle.ts:50-54`, `orchestrator-continue.ts:370`). Решение Orchestrator-а: перезапуск, который worfy делает сам, ожидание сохраняет и взводит снова при старте, без второго запроса подтверждения; выход человеком отменяет его, как написано в `orchestrator-modes.md:104-105`.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; сообщение и «continue» уходят не больше одного раза.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <changed test files>` 275 tests green, `update-wiring.test.ts` without repeats exit 0 · mac - · ccf6049b0cbbe4c86b5711c4e9f64a68256f6c21
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <changed test files>` 130 tests, green but the old first-run-only test of `update-wiring.test.ts`, which is green without repeats · mac - · 376f51b75eca661bc6ba67b76497518cd402883c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts test/contract/app-orchestrators-pause.test.ts --repeats 9` exit 0 · mac - · 2d67d7c63be7fb79e0000a7ff88453dee0e7e8fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-pause.test.ts --repeats 9` exit 0 · mac - · a8d905ad3fe035c77eb8b1c1e808caf8674a186d
- [x] Сборка, вытеснившая объявленный Update, упала: сообщение для X, затем `building` и `failed` для Y дают ровно одно сообщение каждому Project-у, которому сказали, и с перезапуском worfy между ними тоже.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts test/contract/app-orchestrators-pause.test.ts test/contract/continuity.test.ts` exit 0 · mac - · ccf6049b0cbbe4c86b5711c4e9f64a68256f6c21
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts --repeats 9` exit 0 · mac - · 376f51b75eca661bc6ba67b76497518cd402883c
- [x] Прежние test-ы continuity, Orchestrator-а, Update и Limits зелёные, mutant-ы красные. `docs/features/sessions.md`, `updates.md`, `orchestrator-modes.md`, `projects.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <113 test files of the touched modules>` exit 0, 31 mutants red, `node scripts/check-feature-docs.mjs` exit 0 · mac - · ccf6049b0cbbe4c86b5711c4e9f64a68256f6c21
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <113 test files of the touched modules>` exit 0, 55 mutants red, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 376f51b75eca661bc6ba67b76497518cd402883c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <111 test files of the touched modules>` exit 0, 63 mutants red, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 2d67d7c63be7fb79e0000a7ff88453dee0e7e8fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <112 test files of the touched modules>` exit 0, 68 mutants red, `node scripts/check-feature-docs.mjs` exit 0 · mac - · a8d905ad3fe035c77eb8b1c1e808caf8674a186d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/continuity.ts`, `app-orchestrators.ts`, `orchestrator.ts`, `orchestrator-continue.ts`, `limits.ts`, `project-limits.ts`, `src/main/update/`

## Итог

Все шесть пунктов и дополнение к пункту 4 подтвердились красными test-ами и исправлены.

- **1. Другая беседа.** `Continuity.one` спрашивает `replaced` ещё раз, когда Orchestrator уже открыт. Беседа другая — текст не уходит, очередь возвращается held с `REPLACED_REASON`. После снятия паузы то же.
- **2. Закрытый Orchestrator.** На `closed` снимаются таймер возврата и `wanted`. Закрыт и второй путь: Orchestrator закрыли, пока worfy пробовал сменить ему режим.
- **3. Старое слово об Update.** Сообщение «Update X is ready…» из очереди до старта выбрасывается, если worfy больше не ждёт перезапуска именно в X (`boundaryMessageOver`). Остальные сообщения остаются. «continue <epic>» теперь получает и Orchestrator, оборванный «Restart now» посреди хода: после сообщения об этом ходе, и только если сам ход продолжается.
- **4. Неудачная установка.** `waveRestart` отвечает `failed`, и Orchestrator получает «worfy was not updated to X; continue <epic>.» с wave-brief. Сообщение об оборванном ходе тоже больше не говорит, что worfy обновлён.
- **4, дополнение. Упала сборка, вытеснившая X.** Запись о X очищается, Wave каждого Project-а, которому сказали, той же записью файла переходит в `waveHeld` и уходит сразу (`WaveBoundary.letGo`, `Continuity.goOn`, `wavesGoOn`). Если worfy упал до отправки, сообщение шлёт следующий старт. В Project-е на паузе оно ждёт её снятия.
- **После review.** То же сообщение получают Orchestrator-ы, когда настройку выключили или сборку отложили перед установкой. Предел у всех трёх случаев один — 3 часа самого ожидания от сообщения о границе Wave (`WAVE_BOUNDARY_LIMIT_MS`, решение Orchestrator-а, 2026-12-25): позже не уходит ничего, а запись снимается, иначе worfy, закрытый на несколько дней, сам начал бы Wave. Запись об X кончается вместе с её установкой, а перезапуск без `result.json` кончает ожидание с toast-ом о причине. Если следующий Update готов до снятия паузы, Project переходит в его ожидание и сообщения о старом не получает. Сообщение, которое не ушло, потому что Orchestrator не открылся, шлёт следующий старт. В Project-е на паузе ожидание Limits не открывает Orchestrator и не трогает прежний процесс до её снятия.
- **После второго review.** «continue <epic>» снова уходит после снятия паузы и после падения worfy, если Orchestrator был посреди хода: сообщение об этом ходе само помечало Wave решённой. Теперь сообщения, которые worfy возвращает Orchestrator-у из записи (о ходе и очередь за ним), не считаются работой, которая занимает место Wave (`goesOn`): Wave переживает и паузу, нажатую сразу после них, и падение worfy до «continue». Предел в 3 часа теперь действует и при следующем старте (`until` в `waveHeld`). Если настройку выключили и включили, пока Orchestrator открывался, он ничего не получает и ждёт перезапуска. Если её выключили, когда worfy уже выходит ради перезапуска, никто не отпускается: решает следующий старт.
- **5. Limits.** Аккаунт запуска едет в `QueryRequest.account`, `LimitsByAccount.observe` берёт его, а Project спрашивает только у Session без аккаунта.
- **6. Ожидание Limits.** `quitForUpdate` записывает ожидания в состояние Update (`src/main/update/limits-waits.ts`), старт берёт их один раз и взводит снова. Любой другой выход ничего не пишет.

Что стоит знать:

- «Restart now» и roll back идут через ту же функцию, поэтому ожидание Limits сохраняют и они: это тоже перезапуск, который делает worfy. Ожидание повтора после API error не сохраняется: ticket говорит только о Limits.
- Ожидание не взводится, если старт пришёл больше чем через час, Auto-continue выключен, в Orchestrator-е уже работали или открылась другая беседа.
- Сообщение пункта 4 подчиняется прежним правилам continuity: не больше двух продолжений Wave за час, Orchestrator у Autopilot run-а его не получает.
- Прежний test «a restart into a commit that does not run now … continues nothing» изменён: он закреплял поведение, которое пункт 4 отменяет.
- К ADR-0108 дописан Amendment от 2026-12-25.
- Limits у Codex пишутся первому аккаунту, какой бы аккаунт ни был у Session (`src/main/vendors/codex/session.ts`); ticket говорит о `rate_limit_event`, поэтому не исправлено.

Не проверено: настоящий Update с перезапуском приложения, настоящий Claude Code, e2e, Windows. gate fast не запускался: полный run делает CI.
