# 09: Quarantine четырёх flaky-файлов и починка до срока

Type: task
Status: blocked 2026-11-30T22:26Z
Blocked reason: the code is merged (#2403, #2405, #2455); item 3 needs 14 days of main push runs without these failures, until 2026-12-14
Waits: agent
PR: #2455
Branch: worfy-dev-speed/09
Blocked by: —
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 7; «Откуда», «Flaky test-ы»; «Ticket-ы», 09; «Риски»
(«Quarantine прячет настоящую поломку»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: Quarantine меняет то, что держит `ci-ok`).
`test/quarantine/**` — путь проверки worfy (worfy-harness-guarantees, Q4 (а)): trail ниже его называет.

## Что сделать

Падения job-ов CI за месяц вне массовых поломок: `test/contract/harness-scripts-1.test.ts` — 27 на 17 несвязанных
ветках; `test/e2e/autopilot-faults.spec.ts` — 13 на 8; `test/e2e/limits-vendors.spec.ts` — 12 на 8 (и самый длинный
красный `main`, 23,6 h 2026-11-13); `test/e2e/evidence-capture.spec.ts` — 9 на 7, два раза flaky на той же SHA.

1. **Какие test-ы.** По log-ам упавших job-ов последних 30 дней (`gh run view --job <id> --log-failed`, фильтр по имени
   файла) — имена упавших test-ов каждого файла, платформа, текст падения; с последнего исправления test-а
   (`git log -- <файл>`) падения были? Test, который больше не падает после исправления, — в «Итог», без записи.
2. **Записи Quarantine** по правилам `test/quarantine.ts` (шапка `:1-40`): одна запись `test/quarantine/<id>.json` на
   test — `runner` (vitest или playwright), `file`, `test`, `platforms`, `reason` (run-ы, job-ы, текст падения,
   гипотезы), `owner: "worfy-dev-speed 09"`, `since` — сегодня, `until` ≤ 14 дней; объявление `quarantined('<id>')` вместо
   `it`/`test`. Предел — 15 записей вида quarantine (сейчас занята одна).
3. **Причина и исправление до `until`.** Для каждой записи — причина (timing, порядок, общий ресурс, нагрузка машины,
   окно до paint), исправление, запись снята. Timeout-ы не поднимать (единый множитель, `rules.md` Profile-а).
4. **Если test не поддаётся** (не меньше двух попыток или дня), покрыт в другом месте и не сторожит разрушающее
   действие — удалить по правилу проекта (решение владельца 2026-10-28) в этом же PR с review; что покрывает его
   поведение — в «Итог».
5. Сколько PR: записи — первым PR (чтобы CI перестал краснеть сразу), исправления — следующими PR того же Ticket-а;
   Ticket `done`, когда все записи сняты.

## Где в коде

- `test/quarantine/` (новые записи), `test/quarantine.ts`, `test/e2e/quarantine.ts` (только читать)
- `test/contract/harness-scripts-1.test.ts` и shell test-ы, которые он запускает (`harness/bin/tests/*.test.sh`,
  `harness/hooks/tests/*.test.sh` — какие именно, видно в log-ах)
- `test/e2e/autopilot-faults.spec.ts`, `test/e2e/limits-vendors.spec.ts`, `test/e2e/evidence-capture.spec.ts` и код, на
  котором они падают (найти при разборе)
- `test/unit/quarantine.test.ts` (пределы записей)
- `harness/bin/wave-gate` (перехват устаревшего pid-файла: `EPERM` при mkdir на Windows; добавлен в PR 2 по слову
  Orchestrator-а) и `harness/bin/tests/fixtures/` (preload для test-а)

## Готово, когда

- [ ] Записи Quarantine для каждого упавшего test-а четырёх файлов проходят пределы: `pnpm test --
      test/unit/quarantine.test.ts` exit 0; таблица в «Итог»: test, платформа, число падений, run-ы.
  - evidence: test-run pass · `pnpm test -- test/unit/quarantine.test.ts` exit 0 · mac - · 0b55340bba3c4f3f1ef4490b7e13c13d08cd6ebd
  - evidence: test-run pass · `pnpm test -- test/unit/quarantine.test.ts` exit 0 · mac - · 723abcb382e83fefcd1629dd5d8f44b15ff2de0b
  - evidence: review pass · PR #2455 · - - · 97efde78b481d4de3c5630919c142fc1f2d989a5
- [ ] Для каждой записи — причина в «Итог» и исправление: vitest-test — 20 повторов подряд зелёные локально
      (`WORFY_QUARANTINE=only`, цикл с exit code каждого) и под нагрузкой полного `pnpm test`; e2e-test — зелёный на
      CI этого PR в каждом shard-е, где он идёт (локальный e2e запрещён владельцем).
  - evidence: review pass · PR #2455 · - - · 97efde78b481d4de3c5630919c142fc1f2d989a5
- [ ] После снятия записей: 0 падений этих test-ов в push run-ах на `main` за 14 дней — число по `gh api` в «Итог»
      (последний PR Ticket-а) или в Ticket 10.
  - evidence: review pass · PR #2455 · - - · 97efde78b481d4de3c5630919c142fc1f2d989a5
- [ ] Удалённый test (если был) — по правилу проекта, покрытие названо; ни одной записи этих файлов после `until`.
  - evidence: review pass · PR #2455 · - - · 97efde78b481d4de3c5630919c142fc1f2d989a5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head каждого PR, включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46497885555/job/142134970445 · ci - · 97efde78b481d4de3c5630919c142fc1f2d989a5

## Итог

### PR 1 — записи Quarantine (2026-11-29)

**Откуда числа.** 291 упавший CI run за 30 дней (с 2026-10-30), 880 упавших job-ов; log-и 562 из них (без `ci-ok`,
`lint-typecheck`, `macos-package`) скачаны целиком. Плюс поиск по 4729 job-ам e2e и test-ов всех CI run-ов с 2026-11-14
(987 run-ов, без отменённых), зелёных и красных: строки `✘`/`FAIL` с именем одного из четырёх файлов. Ещё 7 log-ов —
повторно, ради текста падения. Всего прочитано около 5300 log-ов job-ов. Доля, которую не удалось проверить: 102 из
2281 log-ов e2e пришли пустыми; 368 из 385 run-ов дали читаемый log macOS e2e. Повторы vitest, прошедшие с CI retry
(строка `FLAKY vitest …`), в зелёных job-ах с 11-14 первый поиск не нашёл бы: шаблон был в нижнем регистре. Для
`harness-scripts-1` их искали отдельно, выборкой (раунд ревью 1, ниже).

**Записи** (`test/quarantine/*.json`; `owner: "worfy-dev-speed 09"`, `since` 2026-11-29, `until` 2026-12-13; только
`darwin`: на Windows с 11-14 ни одного падения этих test-ов):

| Запись | Test | Платформа | Падения с 11-14 | Run-ы (job) |
|---|---|---|---|---|
| `autopilot-faults-killed-run-goes-on` | `autopilot-faults.spec.ts:87` — SIGKILL посреди Wave, тот же Run идёт дальше | macOS e2e | 3 FLAKY (первая попытка красная) | push `main` 45306858000 (138152794504), PR 45751645917 (139680815986), PR 46192989294 (141127861625) |
| `autopilot-faults-killed-while-merging` | `autopilot-faults.spec.ts:160` — app убит, пока implementer вливает PR | macOS e2e | 1 FLAKY | PR 46205511283 (141167253913) |
| `evidence-capture-clip-frame-cannot-be-taken` | `evidence-capture.spec.ts:745` — кадр листа не снять | macOS e2e | 1 FLAKY; красный 11-18, 11-12 | PR 45294141592 (138110601718), PR 44246443815 (134606501528), PR 43281113461 (131402750572) |
| `evidence-capture-clip-frame-never-comes-back` | `evidence-capture.spec.ts:756` — кадр не приходит после destroy окна | macOS e2e | 3 FLAKY за 11-27; красный 11-10, 11-12 | PR 45926338828 (140268555787), PR 45995656110 (140494384985), PR 46020874317 (140580017426) |

Занято 5 записей вида quarantine из 15 (была одна, `browser-mcp-service-worker-origins`).

**Причины, которые видны по log-ам** (сами исправления — следующими PR этого Ticket-а):
- Оба test-а evidence-capture с 11-18 падают одинаково: `an uncaught exception of main ended the app with exit code 70:
  TypeError: Object has been destroyed at BrowserWindow.visibilityChanged (node:electron/js2c/browser_init)`. Сценарий
  test-а сам зовёт `BrowserWindow.destroy()`. `visibilityChanged` — собственный listener Electron на show, hide, minimize,
  maximize и restore окна; своих таких listener-ов в `src/main` нет. Гипотеза: на macOS одно из этих событий нативного
  окна приходит уже после `destroy()`, и listener Electron зовёт метод уничтоженного окна. Направление исправления:
  сценарий снимает эти listener-ы перед `destroy()` или прячет окно до него. Проверка — только CI (локальный e2e
  запрещён).
- Оба test-а autopilot-faults падают в общем `killedInWave1` (`autopilot-faults.spec.ts:66`) примерно через 4 s:
  сразу после SIGKILL `journals(world.dataDir)` пуст, хотя poll на `:58` только что видел журнал из четырёх строк.
  В той же попытке Playwright пишет ENOENT на файл своей папки artifacts во временной папке (живой `.trace` или
  `resources/*.html`). Значит, файлы во временной папке пропадают в двух местах сразу. Журнал только дописывается
  (`src/main/autopilot/journal.ts`), не переименовывается и не удаляется. Кто удаляет — не установлено. Retry каждый
  раз зелёный.

**Без записи:**
- `test/contract/harness-scripts-1.test.ts`: 26 упавших job-ов на 16 ветках за 30 дней, все — PR run-ы, ни одного на `main`.
  Каждое падение — ошибка самой ветки, которую поймал shell test. В каждом из 26 log-ов ошибка стоит дважды: CI retry
  тоже красный. Часто красны сразу Linux и Windows на одной SHA. Примеры текстов: `plugin-neutral.test.sh` на worfy-polish/130, /131 и
  worfy-harness-guarantees/06; `ticket-evidence.test.sh` на worfy-multi-repo-ticket/01 (две SHA, Linux и Windows);
  Windows-пути и symlink в `land-epic-story.test.sh` на worfy-code-stories/07; `guard-areas.test.sh`: «want deny by
  os-settings, got: allow» на worfy-harness-guarantees/06. Красными эти job-ы сделали ошибки веток, а не flaky test.
  Но flaky shell test job не краснит: он проходит на retry и оставляет строку `FLAKY vitest …`. Таких строк найдено две:
  - в 562 log-ах упавших job-ов за 30 дней — одна: `wave-gate-heartbeat.test.sh`, macos-tests, push `main` 3f939821a,
    2026-11-03 (job 125815182538). Старше 14 дней;
  - в выборке из 50 зелёных job-ов с 11-14 — одна: `wave-gate-merge.test.sh`, Windows (`windows (harness-scripts 2/2)`),
    PR run 46231673434 job 141248674169 (worfy-dev-speed/08 99e03815b, 2026-11-29). Ветка не трогала `wave-gate`.
    Выборка: 32 зелёных CI run-а с 11-14, взятых через равные промежутки из 981 (каждый 45-й, два сдвига), из них все
    job-ы `windows (harness-scripts 1/2|2/2)` и `macos-tests` — 52 job-а, взяты первые 50 (20 + 20 Windows, 10 macOS).
    `harness-scripts-1` шёл в 48 из 50; поиск `FLAKY vitest test/contract/harness-scripts-1` без учёта регистра. Job-ы
    `linux-tests` в выборку не вошли.
  Текст первой попытки `wave-gate-merge.test.sh`: `FAIL pid stale race: … [wave-gate] error: Error: EPERM: operation not
  permitted, mkdir '…\pidstale\repo\.git\worfy-wave-gate.pid.takeover'`. `harness/bin/wave-gate:318-320` при
  `mkdirSync(token)` считает «другая проверка уже берёт файл» только `EEXIST`. Гипотеза: на Windows mkdir папки, которую
  другой процесс как раз удаляет, даёт `EPERM`, и проверка падает с ошибкой вместо ответа «another wave-gate check is
  taking over». Если так, это ошибка самого `wave-gate` на Windows, а не только test-а.
  Записи нет: метку `quarantined('<id>')(name, …)` проверка ищет в файле записи
  (`test/quarantine.ts`, `markedNames`). Shell test-ы объявлены одним `it.concurrent.for(toRun)` в
  `test/harness-scripts-suite.ts`, а `harness-scripts-1.test.ts` — одна строка `harnessScripts(1)`, и разбиение
  перекладывает shell test между файлами 1–4. Чтобы поставить запись на один shell test, нужно менять suite и
  проверку меток, а это вне файлов Ticket-а. Решать Orchestrator-у: исправление `wave-gate` (обработать `EPERM` как
  `EEXIST` на win32) следующим PR или такая правка suite.
- `test/e2e/limits-vendors.spec.ts`: с 2026-11-14 ни одного `✘`. Все падения — две массовые поломки: 11-08 (main
  3cc57c1e4…, вместе с autopilot-faults и evidence-capture) и 11-12 22:28 – 11-13 22:36.
  Их исправили #1855 (2026-11-14, 7-дневный reset закреплён на среду) и #1939 (2026-11-17, дата из `WORFY_NOW`).
- `autopilot-faults` «GitHub out of reach…» и «a Run the restart cut off for the third time…»: падения только 11-05 – 11-18,
  в массовых поломках и на ветке worfy-continuity/06, которая этот test и меняла; с 11-18 нет.
- `evidence-capture` captureScreenshot (оба test-а) и «recordClip: a Ticket in focus mode…»: только 11-04 и 11-08
  (вторая дата — массовая поломка); с 11-14 нет.

**Красный test первым:** `quarantined('<id>')` у четырёх test-ов без записей — `pnpm test -- test/unit/quarantine.test.ts`
exit 1 («has no entry for this file in test/quarantine/» ×4); с записями — exit 0, 43 passed.

### PR 2 — исправления (2026-11-29)

**Красный test первым.** `harness/bin/tests/wave-gate-merge.test.sh`, новый случай «pid token EPERM». Preload
`harness/bin/tests/fixtures/takeover-eperm.cjs` (через `NODE_OPTIONS --require`) делает так, что mkdir папки
`*.takeover` падает с `EPERM`. Так на любой системе повторяется то, что Windows-job 141248674169 показал на
настоящей гонке. До исправления: `HOME=<mktemp> bash harness/bin/tests/wave-gate-merge.test.sh` — exit 1, «passed 58,
failed 1», проверка падает со стеком `Error: EPERM`. После — exit 0, «passed 59, failed 0».

**`harness/bin/wave-gate`.** `EPERM` при mkdir токена перехвата, когда токен есть, значит то же, что `EEXIST`: другая
проверка перехватывает файл, эта уступает с сообщением «another wave-gate check is taking over» и exit 1. Если токена
нет, это не чужой перехват: попытка повторяется, а `EPERM` на всех пяти попытках кончается ошибкой «could not create
<pid file>: EPERM: …», и устаревший pid-файл остаётся (review PR #2405, round 1). Второй случай test-а — `EPERM` без
токена; на прежней правке он красный («passed 59, failed 1»), сейчас «passed 60». Отступление от
брифа: условие не ограничено win32. Ограничение пришлось бы проверять подменой `process.platform`, а она переключает
`harness/lib/e2e-lock.cjs` на чтение времени старта процесса через Windows (`:90`, `:123`). На POSIX права на папку дают
`EACCES`, а `EPERM` от mkdir внутри `.git` почти не встречается. Если встретится без токена, проверка выйдет с кодом 1
и сообщением «could not create» с текстом `EPERM`.

**evidence-capture — оба test-а, записи сняты.** Сценарии больше не зовут `destroy()` напрямую.
`destroyFirstWindow` (`test/e2e/evidence-capture.spec.ts`) сначала снимает с окна собственные listener-ы Electron с
именем `visibilityChanged`, потом уничтожает окно. Случай «a frame of the sheet that cannot be taken» ждёт, что снят
хотя бы один такой listener: если Electron переименует свой listener, test станет красным, а не снова flaky.
Доказательство — job-ы `macos-e2e` на CI этого PR (локальный e2e запрещён). Если test-ы там упадут, записи
возвращаются.

**autopilot-faults — записи остаются, причина не установлена.** Ещё 3 log-а (job-ы 138152794504, 141127861625,
141167253913): упавшая попытка идёт 3,8 s против 7,5 s у зелёного retry. Ошибок app в log-е нет. ENOENT Playwright
приходится на файл `resources/<sha>.html` или `.trace`. Гипотеза (не проверена): этот ENOENT — след
`app.context().tracing.stop()` на убитом app (`test/e2e/helpers.ts:214`), который убирает общие файлы трассы
worker-а. Пропажу журнала он не объясняет. Log-ов на разбор в PR 2 ушло 3 из разрешённых 50.

**Путь приложения — отдельный Ticket.** Тот же listener Electron может уронить main у пользователя. Окно входа
Integration уничтожается показанным (`src/main/integrations/auth/oauth.ts:141`, `:173`). Заведён
[worfy-polish 184](../../worfy-polish/issues/184-окно-входа-integration-роняет-main-при-destroy.md); `oauth.ts` в этом
PR не правится. Причина та же, что нашёл worfy-polish 112: `hide` после `destroy()` на macOS.


### PR 3 — причина autopilot-faults (2026-11-30)

**Причина найдена: test заканчивался раньше своего тела.** Доказательство — trace самого test-а (`test.trace` из
`trace.zip`) упавшей попытки `autopilot-faults.spec.ts:86` в артефакте `e2e-results-1-1` PR run-а 45751645917 (job
139680815986). По времени: poll журнала зелёный (107655 ms), SIGKILL (107657–107682), `Stop tracing` из
`saveArtifacts` (`test/e2e/helpers.ts:215`) начат в 107682. В 107692 приходит ошибка
`ENOENT … playwright-artifacts-…/<hash>.trace` без стека, и **сразу начинается `afterEach`**, хотя `Stop tracing` ещё
идёт (кончится в 107695 с «Target page, context or browser has been closed»). Рядом в stderr —
`PromiseRejectionHandledWarning`. Потом тело test-а продолжается и падает на `:65`: `afterEach` уже удалил `scratch`,
а с ним журнал. Log job-а 141167253913 (второй test, `:159`) показывает то же: ENOENT (`stat … .trace`), та же
строка предупреждения и TypeError.

Цепочка по коду Playwright 1.63:
1. Playwright запускает Electron с временной папкой artifacts (`playwright-artifacts-*` в `os.tmpdir()`), в ней
   живой trace. Когда процесс app закрывается, `launchProcess` удаляет эту папку (`removeFolders(tempDirectories)`).
2. `tracing.stop({ path })` на убитом app в редкий момент ещё получает список файлов trace. Его zip
   (`localUtils.zip`) создаёт promise до `await`-ов mkdir и записи stack-ов. yazl ловит ENOENT на файле, который
   удаление только что забрало, и отклоняет этот promise, пока на него никто не ждёт: это unhandled rejection.
3. Worker Playwright (`process.on('unhandledRejection')` → `unhandledError` → `_stop()`) засчитывает её как падение
   текущего test-а и прерывает его: hooks идут сразу, тело test-а ещё работает.
4. `afterEach` спецификации удаляет `scratch` (там `WORFY_DATA_DIR` мира), тело читает `journals()` — пусто.

ENOENT Playwright и пропажа журнала — одно событие: первое — причина, второе — следствие. Гипотеза об «уборке
temp-папки» снята: кроме своей папки artifacts, Playwright ничего не удаляет, а журнал удаляет `afterEach`
самого test-а.

**Исправление.** `close()` из `launchApp` не снимает ни trace, ни screenshot у app, чей процесс уже вышел
(`hasExited` и `artifactsToSave`, `test/e2e/end-app.ts`). Такой trace уже удалён вместе с папкой artifacts, так что сохранять нечего;
в зелёных попытках `tracing.stop` тут тоже падал («Target … closed»), и его поглощал `within`. Исправление
действует для всех `close()` после выхода процесса app: `session-restart.spec.ts:131` (после SIGKILL) и
`autopilot-quit.spec.ts:64` (app вышел сам) тоже его получают. Timeout-ы не тронуты, retry не добавлен. Обе записи Quarantine удалены, `quarantined(...)` заменены на
`test(...)`.

**Красный test первым:** `test/contract/e2e-end-app.test.ts`, `describe('hasExited')`, два случая.
До `hasExited` — `pnpm test -- test/contract/e2e-end-app.test.ts` exit 1 («hasExited is not a function» ×2,
8 passed). После — exit 0. Сам flaky test локально не запускался (локальный e2e запрещён владельцем).

**Что доказывает CI этого PR.** Зелёный `macos-e2e` этого PR причину **не доказывает**. Test падал примерно 4 раза
на 368 job-ов macOS e2e, около одного раза на 100 job-ов, и один зелёный run не отличает «исправлено» от
«не исправлено». Он показывает только, что test-ы снова идут и что исправление ничего не сломало. Причину
доказывает пункт 3 «Готово, когда»: 0 падений этих test-ов в push run-ах на `main` за 14 дней после снятия записей.

**Review round 1 (PR #2451).**
- Решение «что сохранить при close()» вынесено в чистую функцию `artifactsToSave({ windowGone, exited, tracing })`
  рядом с `hasExited` (`test/e2e/end-app.ts`), и `close()` из `launchApp` берёт его оттуда. Контрактный test
  `describe('artifactsToSave')` в `test/contract/e2e-end-app.test.ts`: у вышедшего процесса нет ни `tracing.stop`,
  ни screenshot; у живого app с окном есть оба; у живого app без окна есть только trace; trace, который не
  запускали, не останавливается; плюс случай с настоящим `endApp`. Mutant-ы, каждый в копии файла (после прогона
  файл восстановлен из копии): `exited` не учитывается вовсе — exit 1, 2 failed; не учитывается только для
  screenshot — exit 1, 1 failed; только для trace — exit 1, 2 failed.
- Windows (`child` — это cmd.exe над app): screenshot по живому pid app не делал, это осознанная уступка. Довод
  round 1 («Playwright освобождает context вместе с app, и screenshot не снять») был неверен, review round 2 его
  поправил. Выход cmd.exe освобождает только dispatcher `ElectronApplication`
  (`playwright-core` 1.63, `coreBundle.js:44302`, `:55563-55566`). Родитель dispatcher-а context — scope
  (`:55557`), страница — потомок context, а CDP-соединение живёт, пока жив Electron. Значит, если Electron
  переживёт cmd.exe (kill его не задел), окно может быть живым, а screenshot его всё равно не будет сделан: для
  screenshot и trace решает один выход `hasExited(child)`. Trace там тоже уже удалён: папка artifacts уходит вместе
  с cmd.exe. Такой app и так покажет проверка самого kill: `endApp` отклоняется, если процесс app пережил SIGKILL.
  Связывать screenshot с pid app на win32 не стал: понадобились бы ожидание pid внутри `close()`, ветка по
  платформе и свой test ради редкого случая.

Log-ов на разбор в PR 3: 1 log job-а (141167253913) и 2 артефакта run-а 45751645917 из разрешённых 30.
