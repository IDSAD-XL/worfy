# 462 — Продолжение Epic-а после оборванного хода: пауза, падение, Masking

Type: task
Status: done 2026-12-25T22:53Z
PR: #3483
Branch: worfy-polish/462
Blocked by: 447
Source: review 447 (раунды 3 и 4), 2026-12-25; каждый пункт показан probe-ом reviewer-а

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

447 влит в версии 65e69f202. Упрощение, которое закрывает пункты 1–3, лежит в ветке `worfy-polish/462-orchestrator-goes-on` (коммиты a8d905ad3 и 59abcad1a, поверх 65e69f202), но в нём два дефекта: пункты 4 и 5. Взять его за основу и исправить их.

1. **Пауза нажата снова.** `src/main/agent/app-orchestrators.ts:656` (версия 65e69f202): пауза, нажатая ещё раз сразу после сообщения об оборванном ходе, теряет «continue <epic>».
2. **Падение между двумя сообщениями.** `src/main/agent/continuity.ts:844`: worfy упал после сообщения о ходе и до «continue <epic>»; следующий старт второго не шлёт.
3. **Человек увёл Orchestrator на паузе.** Test, который держит: Epic не навязывается, ход человека продолжается.
4. **Ожидание Limits** (дефект упрощения, `app-orchestrators.ts:645-646`). Запись `idle` с удержанной очередью доходит до `goesOn` с пустым списком, `worked.add` срабатывает без сообщения, и `waitOnForLimits` молча пропускает Project. Ставить `worked`, только когда worfy что-то возвращает.
5. **Masking** (дефект упрощения, `continuity.ts:1097`, `app-orchestrators.ts:577`). `goesOn` получает исходный текст, событие `prompt` несёт текст после Masking («Ticket ‹WORD_1›-epic/03»). Сообщение worfy сочтено чужим, Wave закрыта. Сравнивать текст, который дошёл до агента (`onText` в `send`), или номер сообщения, а не строку.
6. **Тот же текст от человека** (low). Человек удалил сообщение из возвращённой очереди и набрал такой же текст сам: оно считается сообщением worfy. Уйдёт само, если пункт 5 сделан по номеру.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления, через настоящую сборку приложения (`test/contract/app-orchestrators-pause.test.ts`); пункт 5 с Masking на обоих Vendor-ах.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-pause.test.ts test/unit/agent-queue.test.ts --repeats 9` exit 0; without the fix 10 tests red on the simpler version, 9 on main · mac - · e7c6ec705f7145863f0b33672f9fdf0f3c12cdcd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-pause.test.ts test/contract/masking-unreadable.test.ts test/unit/agent-queue.test.ts --repeats 9` exit 0; 12 of the 14 tests added after the review red on ee2cca847 · mac - · eb1e961a8ad8ddbf029b2adf44dfab5b06a78d43
  - evidence: review pass · PR #3479 · - - · d033dd129c213043023b201049c5a8a9031eaa36
- [ ] Прежние test-ы Continuity, Update и Limits зелёные, mutant-ы красные, в том числе выжившие в review: удержанная очередь попадает в `texts`; `goesOn` стирает прежние тексты; `goesOn` не ставит `worked`. `docs/features/updates.md` и Amendment-ы говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <175 test files around the touched modules>` exit 0, 18 mutants red, `node scripts/check-feature-docs.mjs` exit 0 · mac - · e7c6ec705f7145863f0b33672f9fdf0f3c12cdcd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <201 test files around the touched modules>` exit 0, 21 of 22 further mutants red (the last one changes nothing), `node scripts/check-feature-docs.mjs` exit 0 · mac - · eb1e961a8ad8ddbf029b2adf44dfab5b06a78d43
  - evidence: review pass · PR #3479 · - - · d033dd129c213043023b201049c5a8a9031eaa36
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3479 · - - · d033dd129c213043023b201049c5a8a9031eaa36

## Где в коде

- `src/main/agent/app-orchestrators.ts`, `src/main/agent/continuity.ts`, `src/main/agent/session.ts`

## Итог

Взята упрощённая версия (a8d905ad3), но без списков текстов: `goesOn` из неё убран. Чьё сообщение, говорит сама Session: событие `prompt` несёт `own`, если worfy продолжает работу, которая у Session уже есть. Это сообщение об оборванном ходе,
очередь, возвращённая вслед за ним, и «continue» от Auto-continue. Сообщение Autopilot Run-а и очередь, отпущенная человеком («Send queued»), `own` не несут.

1. **Пауза нажата снова.** «continue <epic>» ждёт следующего снятия и уходит один раз, с очередью за сообщением о ходе и без неё.
2. **Падение между двумя сообщениями.** Следующий старт шлёт оба, старт после него «continue <epic>» не повторяет.
3. **Человек увёл Orchestrator на паузе.** Ход человека продолжается, Epic не навязывается. То же, если он отпустил удержанную очередь кнопкой «Send queued». На базе это уже работало, test теперь держит.
4. **Ожидание Limits.** Работой считается только то, что ушло. Удержанная очередь ничего не отправляет, и ожидание начинается снова, сразу или после снятия паузы. Если очередь не удержана, её сообщение уходит, и ожидания нет.
5. **Masking.** Текст больше не сравнивается, поэтому Masking ничего не меняет. Проверено на Claude и Codex: пауза, нажатая снова, и падение.
6. **Тот же текст от человека.** Метка стоит на самом сообщении, набранное заново её не имеет.

Найдено по дороге, исправлено в том же месте:

- «continue» от Auto-continue после снятия паузы отнимал место у «continue <epic>», и Epic стоял.
- Человек поработал на паузе, потом следующий Update отпустил новую Wave: её продолжение терялось вместе со старым.
- В упрощённой версии сообщение о границе Wave от более нового Update не снимало старое продолжение, и Orchestrator начал бы новую Wave перед перезапуском. Теперь снимает: Epic продолжит перезапуск в этот Update.

Проверено:

- 13 новых test-ов в `app-orchestrators-pause.test.ts` и один в `agent-queue.test.ts`, плюс test-ы упрощённой версии. Через сборку приложения без исправления красные 10 на упрощённой версии и 9 на базе, остальные держат то, что уже работало. С `--repeats 9` всё зелёное.
- 18 mutant-ов красные. Из выживших в review: удержанная очередь, засчитанная как работа, и сообщение worfy, не засчитанное как работа. Третьего («`goesOn` стирает прежние тексты») больше нет: стирать нечего.
- 175 test-файлов вокруг `session.ts`, `continuity.ts` и `app-orchestrators.ts`, typecheck, eslint изменённых файлов, `check-feature-docs`, `check-cyrillic`: exit 0.

После review (раунд 1):

- **Сообщение человека ещё ждёт в очереди.** Ход идёт, человек пишет «Stop the Epic», паузу снимают до конца хода: «continue <epic>» больше не уходит вслед. Пока сообщение ждёт, Wave держится. Ушло — Wave снята, убрали из очереди — Epic идёт дальше. То же для удержанной очереди, «Send queued», Wave, которую отпустил Update, и перезапуска в этот момент. Проверено с длинным ходом, снятие и удаление из очереди на Claude и Codex.
- **Версия Update-а** идёт полем `update` рядом с `own`: слово из списка Masking в тексте «Update <version> is ready…» её не прячет.
- **Просьба сохранить `docs/product`** место Wave не занимает. Метка у неё не `own`, а `beside`: сообщение `own`, ход которого не начался, при выходе worfy теряется, а просьбу никто не повторит.
- **Человек пишет между снятием паузы и «continue <epic>»:** добавлен test, mutant «kept() не смотрит на settled» красный.
- 14 новых test-ов через сборку приложения и один в `agent-queue.test.ts`; 12 из них красные на версии до review. 21 из 22 новых mutant-ов красные. Оставшийся (новая причина не входит в `HELD_REASONS`) ничего не меняет: Wave к этому моменту уже помечена снятой.
- 201 test-файлов вокруг изменённых модулей, `--repeats 9` изменённых, typecheck, eslint, `check-feature-docs`: exit 0.

После review (раунд 2):

- **Старая записка в удержанной очереди Wave не держит.** Id сообщений, которые стояли удержанными, когда Update отпустил Wave, запоминаются (`stood` в `app-orchestrators.ts`); возвращённые после перезапуска и так помечены `beside`. Держит только то, что человек написал позже. Сообщение, которое в тот момент стояло в очереди за идущим ходом и не было удержано, держит по-прежнему: оно уйдёт само, и это пункт 1 раунда 1.
- **Чат говорит, чего ждёт Epic**, один раз на Wave: «"continue <epic>" waits for the message in the queue…».
- **В удержанную очередь «continue <epic>» не ложится.** Если она удержана и идёт ход, Wave ждёт его конца и уходит мимо записки; в файле она не снята, и перезапуск её пошлёт. Сам `session.ts` (сообщение worfy во время хода попадает в удержанную очередь) не тронут, это отдельный ticket.
- Слово более нового Update, которое ещё ждёт в очереди при снятии паузы: добавлен test.
- 9 новых test-ов через сборку приложения, 5 из них красные на 800b7c507, остальные держат то, что уже работало; 12 mutant-ов красные, в том числе «слово нового Update в очереди не держит». 201 test-файл вокруг изменённых модулей, `--repeats 9` изменённых, typecheck, eslint, `check-feature-docs`: exit 0. С Interrupt проверено только на Claude.

Осталось: worfy упал, пока сообщение человека ждало в очереди, а после старта человек его убрал — Epic сам не продолжится, его продолжает человек. Из двух ошибок выбрана безопасная.

Не проверено: e2e, окно Electron, настоящие Claude и Codex, Windows.
