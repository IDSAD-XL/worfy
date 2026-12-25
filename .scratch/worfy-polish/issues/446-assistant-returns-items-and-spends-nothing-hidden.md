# 446 — Assistant: ушедшая и вернувшаяся причина снова видна, скрытое не тратит Limits; Needs you сохраняет временную папку

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Branch: worfy-polish/446
Blocked by: 430
Source: глубокий review Assistant и Schedules (Opus, Fable; пункт 2 нашли обе), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. У моего PR упал CI, job перезапущен и упал снова: группа `needs-fix` → `waiting` → `needs-fix` с тем же `updatedAt`, и пункт в Waits for you не возвращается. `src/main/assistant/core/sources.ts:281-286` закрывает его через `resolve`, который ключи не удаляет (`attention-core.ts:200`, `:254-282`). То же у строк Health check (`sources.ts:371-375`) и Limits (`:388-394`). Когда причина ушла, её возвращение — новое событие. Пункт, который человек сам закрыл или отложил, от мигания `UNKNOWN` у GitHub не возвращается.
2. Assistant будят пункты, которых человек не видит: Duty выключена, на паузе, сужена до других Project-ов, или вид скрыт через dislike. `wake/app.ts:32`, `wake/planner.ts:178-179` не смотрят `Duties.look` (`duties.ts:349-390`). Решение Orchestrator-а: скрытое не будит, ни пачкой, ни срочно; пункты без Duty будят, как сейчас. Платный check Slack и Jira при выключенной Duty не идёт, как бесплатный check CI (`main-ci-check.ts:162-168`).
3. Check Slack и Jira при исчерпанных Limits считается поломкой connector-а, и ожидание растёт до суток, хотя окно давно сброшено (`sources/connector-check.ts:103-124`, `schedule/scheduler.ts:364`). ADR-0114 обещает проверку Limits. Удержанный check не запускается и не считается провалом, срок — конец ожидания Limits; причина видна в Settings.
4. Уведомление о том же срочном пункте приходит заново после каждого перезапуска worfy (`window/notices.ts:33`), а `assistant.md:686-689` обещает обратное. Рассказанные id хранятся рядом с `card.told`, список не растёт без конца.
5. Scheduled run с Auto-approval передан человеку как Needs you, агент работает дальше, а папка `TMPDIR` уже удалена (`src/main/schedules/run.ts:1258-1264`, `approval.ts:144`, `:175-177`). При Needs you папка живёт до конца Session, остатки убираются при следующем старте worfy; удаляются только папки, которые создал worfy. Done — как сейчас.

Добавлено Orchestrator-ом 2026-12-25 (глубокое чтение Schedules и Update, находки 1 и 3):

6. Выход из worfy или «Restart now» удаляет временную папку run-а, который после старта продолжается: `cutOff` → `approval.close()` → `removeTreeAsync(runTemp)`. Выход закрывает policy и папку оставляет; удаляет её только настоящий конец run-а, в том числе Interrupted после старта.
7. Конец run-а удаляет worktree, в котором человек работает через «Fork from here»: `putAway` → `cleanUp` → `git worktree remove`. worfy сначала спрашивает живые Session-ы о каждой папке run-а; есть живая — «worktree kept».

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed test files of the Assistant, Settings and Schedules exit 0; each item was red before its fix · mac - · 438765de85ab34dc365f1c4d89d7b82e7e9a7f55
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 13 test files changed after the review exit 0; 6 new tests were red before their fix, the others are held by mutants · mac - · 41ce55cdc4070abd7fbdc87f26a2238a515f7b85
- [x] Файл во временной папке run-а цел после выхода из worfy и продолжения run-а; Interrupted и конец run-а папку удаляют. Test красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/schedule-several-repositories.test.ts -t "what a quit and a person leave"` exit 0 · mac - · 438765de85ab34dc365f1c4d89d7b82e7e9a7f55
- [x] Чистый worktree остаётся, пока в любой папке run-а работает вторая живая Session. Test красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-window.test.ts test/unit/schedule-run-outcome.test.ts` exit 0 · mac - · 438765de85ab34dc365f1c4d89d7b82e7e9a7f55
- [x] Прежние test-ы Assistant, Schedules и PR inbox зелёные, mutant-ы красные. `docs/features/assistant.md`, `schedules.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 100 test files of the Assistant, Schedules, the PR inbox and Settings exit 0, 24 mutants red · mac - · 438765de85ab34dc365f1c4d89d7b82e7e9a7f55
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 93 test files of the Assistant, Schedules and the PR inbox exit 0, 16 more mutants red · mac - · 41ce55cdc4070abd7fbdc87f26a2238a515f7b85
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3455 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/assistant/core/`, `wake/`, `sources/`, `schedule/`, `window/notices.ts`, `src/main/schedules/run.ts`, `approval.ts`

## Итог

Все семь пунктов подтвердились красными test-ами.

- **Пункт возвращается.** PR, у которого CI снова упал, строка Health check и окно Limits открывают свой пункт заново, даже если `updatedAt` тот же. Закрытый человеком пункт в тот же день остаётся закрытым. Пока GitHub отвечает `UNKNOWN`, пункт «нужно исправить» не закрывается и не возвращается.
- **Скрытое не будит**, ни пачкой, ни срочно, и не попадает в первое сообщение пробуждения. Показанный снова пункт ждёт, как любой другой, а срочный будит сразу. Пункты без Duty будят, как раньше. Check Slack и Jira идёт, только пока включена его Duty.
- **Limits.** Удержанный check не запускается и провалом не считается, срок — конец ожидания. В Settings стоит «Slack waits for the Limits, next check at 13:00». Check now отвечает отказом, только когда Limits исчерпаны; автоматический check ждёт и выше 80 % пятичасового окна, как пробуждения.
- **Уведомления.** Рассказанные id лежат в `assistant/window.json` рядом с `card.told`; остаются только id пунктов, которые у worfy ещё есть.
- **Временная папка run-а.** При Needs you живёт, пока Session не закрылась и её процесс не вышел. Выход из worfy её не трогает, и run продолжается со своими файлами. Done, Error, Timed out и Interrupted её удаляют. Остатки уходят при старте: только папки с id run-а в имени, не ссылки; если историю прочитать нельзя, не удаляется ничего.
- **Worktree под живой Session** остаётся, строка истории говорит «worktree kept». Позже его удаляет человек через Remove worktree в History, когда закроет свою Session: сам worfy к нему не возвращается. У run-а по нескольким репозиториям живая Session в одной папке оставляет все.

После review закрыты семь мелких замечаний:

- **Таймер пробуждений остаётся всегда.** Если настройки одного Project-а не читаются, ждут только пункты его собственных правил. Остальные Project-ы будят, как обычно. Другая ошибка в расчёте срока даёт новую попытку через минуту.
- **«Show again» и отменённый dislike** сразу сообщают об изменении, поэтому срочный пункт не ждёт до часа.
- **Duty выключили и включили, пока идёт её check:** Check now отвечает, что check уже идёт, и второго платного вызова нет.
- **Скрытый срочный пункт** не теряется, когда срочно будит другой: он разбудит, когда снова станет виден.
- `sessionLiveIn` и `removeTemp` у run-а теперь обязательные поля. Test-ы держат их подключение в приложении и уборку остатков при старте.
- Добавлены test-ы: первое сообщение пробуждения без скрытых пунктов; сломанный connector считается провалом, когда удержаны только автоматические вызовы.

Что стоит знать:

- Когда настройки Project-а снова читаются, пункты его правил будят при следующей проверке: самое позднее через час.

- Duty на паузе скрывает пункты и никого не будит, но её check Slack или Jira продолжает идти: ticket просит остановить его только при выключенной Duty.
- Если worfy ещё не знает, что Limits исчерпаны (ни одна Session об этом не сказала), check всё равно упадёт и посчитается провалом.
- Окно Limits, которое несколько раз переходит от предупреждения к норме и обратно, теперь каждый раз возвращает свой пункт.
- worfy узнаёт живую Session по её рабочей папке. Session, открытую глубже, в подпапке worktree, он не видит; так же работает и Remove worktree.
- Пункт Session моложе порога Duty по-прежнему может разбудить: это не «скрыто человеком», поведение прежнее.

Проверено: 24 mutant-а красные, среди них прежнее поведение каждого пункта. 100 файлов test-ов Assistant, Schedules, PR inbox и Settings прошли, изменённые — ещё и с `--repeats 9`; у `schedule-several-repositories.test.ts` с повторами шли только новые test-ы. После review: ещё 16 mutant-ов красные, 13 изменённых файлов test-ов прошли с `--repeats 9`, 93 файла Assistant, Schedules и PR inbox — по одному разу. `pnpm typecheck` и eslint изменённых файлов — exit 0. Не проверялись окно Electron, Windows, настоящие Slack, Jira, Claude Code и Codex. gate fast не запускался: полный run делает CI.
