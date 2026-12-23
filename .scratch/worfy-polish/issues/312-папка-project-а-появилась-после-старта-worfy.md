# 312 — Папка Project-а, которая появилась после старта worfy, читается без перезапуска

Type: task
Status: done 2026-12-23T03:31Z
PR: #3310
Branch: worfy-polish/312
Blocked by: —
Source: чтение жизни Project-а на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Project лежит на внешнем диске, worfy запущен раньше, чем диск подключён. До перезапуска worfy показывает не те Ticket-ы:

- Silent mode: Epic-ов нет, стоит «Project folder not found», читается `<root>/.scratch` вместо Workflow folder;
- Full mode: Ticket-ы читаются из рабочей папки, а не из `main`, и за refs никто не следит: после merge Ticket остаётся `open`.

Причина: `execFile` с папкой `cwd`, которой нет, отвечает `ENOENT`, как и отсутствие скрипта. `runProfile`
(`src/main/workflow/profile.ts`) принимает это за «there is no profile script» и отвечает `miss: 'none'`. Повторяется
только `failed` (`src/main/workflow/watch.ts`), поэтому ответ остаётся навсегда. `docs/features/projects.md`, «When the
Harness gives no answer», обещает повтор без перезапуска.

## Что делаем

Отличать «нет скрипта» от «нет папки Project-а». Второе — `failed`: worfy спрашивает снова через 10, 30, 60 с и дальше
каждые 5 минут. Проверить остальных, кто запускает скрипты Harness-а с `cwd` Project-а и читает `ENOENT`
(`src/main/ipc/eco-mode.ts`, `bin/ticket`, `bin/epic-status`).

## Готово, когда

- [ ] Contract test на настоящих скриптах `harness/bin`: папки нет при старте, затем она есть; Silent и Full mode приходят к тому же, что при папке на месте. Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-folder-later.test.ts test/contract/workflow-profile.test.ts --repeats 9` exit 0 · mac - · a671505d59f0ec51efe0a1034c0ce45b40523db1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-folder-later.test.ts test/contract/workflow-profile.test.ts --repeats 9` exit 0 · mac - · 45ccb7f9feb5f3eb5fff929b1147ce00a702ba69
- [ ] Harness-а нет вовсе — Full mode сразу, как сейчас; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-folder-later.test.ts test/contract/workflow-profile.test.ts --repeats 9` exit 0 · mac - · a671505d59f0ec51efe0a1034c0ce45b40523db1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-folder-later.test.ts test/contract/workflow-profile.test.ts --repeats 9` exit 0 · mac - · 45ccb7f9feb5f3eb5fff929b1147ce00a702ba69
- [ ] Папка исчезла и вернулась во время работы worfy: проверено, результат в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-folder-later.test.ts test/contract/workflow-profile.test.ts --repeats 9` exit 0 · mac - · a671505d59f0ec51efe0a1034c0ce45b40523db1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-folder-later.test.ts test/contract/workflow-profile.test.ts --repeats 9` exit 0 · mac - · 45ccb7f9feb5f3eb5fff929b1147ce00a702ba69
- [ ] Mutant-ы красные. Windows: `ENOENT` для `cwd` там тот же или другой код — test это учитывает.
  - evidence: test-run pass · `python3 mut.py` 11 mutants, each run of the tests exit 1 · mac - · a671505d59f0ec51efe0a1034c0ce45b40523db1
  - evidence: test-run pass · `python3 mut.py` 21 mutants, each run of the tests exit 1 · mac - · 45ccb7f9feb5f3eb5fff929b1147ce00a702ba69
- [ ] `docs/features/projects.md` называет случай «папки нет».
  - evidence: commit pass · worfy-polish/312: a Project folder that comes after worfy started is read without a restart · - - · a671505d59f0ec51efe0a1034c0ce45b40523db1
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3308 · - - · 8a8df820bb95a7fac163ec937e504ddcda6e5f70

## Где в коде

- `src/main/workflow/profile.ts` — `harnessScriptRunner`, `runProfile`
- `src/main/workflow/folder.ts`, `src/main/workflow/watch.ts`

## Итог

Дефект воспроизведён на настоящих скриптах в обоих режимах; на прежнем коде все 12 test-ов
первого круга в `test/contract/project-folder-later.test.ts` красные.

- **Silent mode.** Ответ «нет скрипта» оставался навсегда, и окно стояло на «Project folder not found».
- **Full mode.** Ticket-ы читались из рабочей папки, refs не отслеживались.

Что теперь:

- После неудачного старта скрипта worfy смотрит на папку. Папки нет — вызов не удался, причина «Project folder not found:
  путь», повтор по прежнему расписанию: 10, 30, 60 с и дальше каждые 5 минут. «Нет скрипта» говорит только собственная
  проверка worfy, поэтому без Harness-а Full mode по-прежнему сразу и без повтора.
- Код системы не разбирается. Для пропавшей папки это `ENOENT`, для файла на её месте — `ENOTDIR`, который node бросает из
  самого `execFile`. Обе формы ловятся, какую бы ни дала Windows; сам Windows здесь не запускался, его проверит CI.
- `ticket root` в папке, которая исчезла сразу после ответа `profile`, — тоже неудачный вызов, а не догадка `<root>/.scratch`.
- Найдено по дороге: git, который не стартовал без папки, запоминался на минуту как «репозитория нет»
  (`src/main/workflow/main-ref.ts`). Из-за этого Full mode и после повтора читал рабочую папку. Исправлено.

**Папка исчезла и вернулась во время работы.** Проверено, было сломано, исправлено здесь:

- Full mode: `main` на возврате читался, но следующий merge не был виден, refs больше никто не отслеживал.
- Silent mode: чтение, которое застало папку пропавшей, оставляло ошибку до следующей правки любого Ticket-а.
- Теперь worfy ищет пропавшую папку каждые 2 с, как Tickets root, и на возврате делает watch refs заново. То же, если
  папку `.git` подменили между чтениями.
- Папка вернулась копированием, и `.git` ещё не целый: git говорит «не репозиторий». Если refs раньше отслеживались, worfy
  спрашивает git снова через 2, 4, 8 с и дальше, не реже раза в 5 минут, и Project при этом не перечитывает. Когда git
  назвал репозиторий, Project читается из `main`, а refs отслеживаются.

**Review, круг 1 (PR #3308).** Правка сама внесла дефект: git не стартовал, хотя папка на месте (git нет в `PATH` worfy), и
Project читался каждые 2 с без конца. Теперь папку ищут, только когда её нет. Если она есть, git спрашивают ещё один раз, и
на этом всё, как на прежнем `main`. Папка, которая репозиторием не была, timer-а не имеет. Test-ы на бесконечное чтение и на
копирование красные на коде круга 1. Добавлены и два пропущенных: `ENOENT` из-за интерпретатора и один timer после нескольких
чтений.

Не закрыто: папка, которая впервые появляется копированием, может застать worfy с ещё не целым `.git`. Refs такого Project-а
раньше не отслеживались, поэтому worfy принимает его за папку без репозитория, как и прежний `main`.

**Настоящий диск (образ `hdiutil`, macOS).** Подключён после старта — Project читается, refs отслеживаются. При отключении
во время работы:

- Обычное отключение macOS отклоняет: «Resource busy», worfy держит на диске открытые файлы.
- Принудительное роняет процесс: libuv вызывает `abort()` в `uv__fs_event`. Это воспроизводится и без worfy: `fs.watch`
  одного файла и `hdiutil detach -force` дают exit 134 на node 24.19.0 и на Node из Electron. Дефект был и раньше, здесь не
  исправлен, нужен свой Ticket. Собранное приложение так не проверялось.

**HANDOFF и ADR.** Подтверждено probe-ом: пока папки нет, их watcher не стартует (`fs.watch` отвечает `ENOENT`), и после
появления папки сам не оживает ни в Full, ни в Silent mode. Открывают их снова смена списка Project-ов или view, которое
открывает документы. Причина другая, чем здесь, и правка шла бы через `src/main/docs/watch.ts` и `src/main/ipc/docs.ts`:
нужен свой Ticket. `docs/features/projects.md` говорит это прямо.

Остальные места: `src/main/ipc/eco-mode.ts` и другие вызовы `runHarnessScript` `cwd` не задают, их это не касается. Перед
`bin/epic-status` worfy сам смотрит, есть ли папка.

Что изменилось для человека: при пропавшей папке в начале строки теперь стоит «worfy could not ask the Harness where the
workflow of this Project lives:», а уже за ним «Project folder not found». Старый Harness, у скрипта которого нет
интерпретатора, теперь тоже неудачный вызов, а не «нет скрипта».

gate fast не запускался: полный run делает CI.
