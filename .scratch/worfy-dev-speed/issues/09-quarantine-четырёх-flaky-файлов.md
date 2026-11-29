# 09: Quarantine четырёх flaky-файлов и починка до срока

Type: task
Status: claimed 2026-11-29T05:22Z
PR: #2403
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

## Готово, когда

- [ ] Записи Quarantine для каждого упавшего test-а четырёх файлов проходят пределы: `pnpm test --
      test/unit/quarantine.test.ts` exit 0; таблица в «Итог»: test, платформа, число падений, run-ы.
  - evidence: test-run pass · `pnpm test -- test/unit/quarantine.test.ts` exit 0 · mac - · 0b55340bba3c4f3f1ef4490b7e13c13d08cd6ebd
- [ ] Для каждой записи — причина в «Итог» и исправление: vitest-test — 20 повторов подряд зелёные локально
      (`WORFY_QUARANTINE=only`, цикл с exit code каждого) и под нагрузкой полного `pnpm test`; e2e-test — зелёный на
      CI этого PR в каждом shard-е, где он идёт (локальный e2e запрещён владельцем).
- [ ] После снятия записей: 0 падений этих test-ов в push run-ах на `main` за 14 дней — число по `gh api` в «Итог»
      (последний PR Ticket-а) или в Ticket 10.
- [ ] Удалённый test (если был) — по правилу проекта, покрытие названо; ни одной записи этих файлов после `until`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head каждого PR, включая Windows verdict.

## Итог

### PR 1 — записи Quarantine (2026-11-29)

**Откуда числа.** 291 упавший CI run за 30 дней (с 2026-10-30), 880 упавших job-ов; log-и 562 из них (без `ci-ok`,
`lint-typecheck`, `macos-package`) скачаны целиком. Плюс поиск по 4729 job-ам e2e и test-ов всех CI run-ов с 2026-11-14
(987 run-ов, без отменённых), зелёных и красных: строки `✘`/`FAIL` с именем одного из четырёх файлов. Ещё 7 log-ов —
повторно, ради текста падения. Всего прочитано около 5300 log-ов job-ов. Доля, которую не удалось проверить: 102 из
2281 log-ов e2e пришли пустыми; 368 из 385 run-ов дали читаемый log macOS e2e. Повторы vitest, прошедшие с CI retry
(строка `FLAKY vitest …`), в зелёных job-ах с 11-14 не искались: шаблон поиска был в нижнем регистре.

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
  os-settings, got: allow» на worfy-harness-guarantees/06. Единственный FLAKY за 30 дней —
  `wave-gate-heartbeat.test.sh`, push `main` 3f939821a 2026-11-03 (job 125815182538). Он старше 14 дней и в упавших
  job-ах больше не повторялся. Flaky test-а здесь нет: число в spec-е считало и падения, которые вызвала сама ветка.
- `test/e2e/limits-vendors.spec.ts`: с 2026-11-14 ни одного `✘`. Все падения — две массовые поломки: 11-08 (main
  3cc57c1e4…, вместе с autopilot-faults и evidence-capture) и 11-12 22:28 – 11-13 22:36.
  Их исправили #1855 (2026-11-14, 7-дневный reset закреплён на среду) и #1939 (2026-11-17, дата из `WORFY_NOW`).
- `autopilot-faults` «GitHub out of reach…» и «a Run the restart cut off for the third time…»: падения только 11-05 – 11-18,
  в массовых поломках и на ветке worfy-continuity/06, которая этот test и меняла; с 11-18 нет.
- `evidence-capture` captureScreenshot (оба test-а) и «recordClip: a Ticket in focus mode…»: только 11-04 и 11-08
  (вторая дата — массовая поломка); с 11-14 нет.

**Красный test первым:** `quarantined('<id>')` у четырёх test-ов без записей — `pnpm test -- test/unit/quarantine.test.ts`
exit 1 («has no entry for this file in test/quarantine/» ×4); с записями — exit 0, 43 passed.
