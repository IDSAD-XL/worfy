# 538: `land` закрывает только то, что попало в главную ветку; gate видит новые папки

Type: task
Status: done 2026-12-28T08:55Z
PR: #3590
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «hooks2», head `17d054100`

Кто: агент. Глубина review — `high`: merge и gate. Номера строк — по этому head, пути от `harness/`.

## Что получает человек

Ticket не становится done, пока его кода нет на главной ветке. Gate проверяет и файлы в новой папке. Две команды `ticket` одновременно не теряют записей.

## Что делаем

1. **[high] PR в другую ветку** (`bin/land:474`, `:1219-1239`, `:1261-1279`, `:2406-2411`): читать `baseRefName`; не главная ветка — PR ждёт с причиной, Ticket не закрывается, `--check` не отвечает `ready`. В `skills/ship-ticket/step-8-pr-and-ci.md:21` — `--base` из Profile. То же в `wave-gate merge` и в docs queue.
2. **[med] Новая папка, которой нет в git** (`hooks/gate.mjs:555`, `gate-resolve.mjs:109`, `:228`): `--untracked-files=all`; большая папка без `.gitignore` не вешает gate.
3. **[med] Две команды `ticket` на одном файле** (`bin/ticket:443-456`, `:611`; образец `markLocal`, `:1401`): lock вокруг чтения и записи, своё имя временного файла; lock умершего процесса не держит вечно.
4. **[low] Stop hook без счётчика** (`hooks/stop.mjs:276-284`): счётчик не записался — ход не держать.
5. **[low] Red после того, как правки выброшены** (`gate.mjs:1120-1125`): дерево равно base — red снят, или текст называет выход.
6. **[low] `preflight` и `upstream/main`** (`bin/preflight:459`, `:544`): fetch того remote, который назван в base.
7. **[low] `ticket claim` на done** (`bin/ticket:741`): отказ без `--force`.
8. **Подозрения, проверить:** зелёный `fast` снимает red от `full` (`gate.mjs:1333`); больше 100 check runs на head (`land:495`); `after-compact.mjs:383` при `parallel: single`; `preflight:598` и путь с пробелом; `master` без `origin/HEAD`.

## Готово, когда

- [ ] Пункты 1–7: test, красный без исправления, с временным HOME, временными репозиториями и stub вместо `gh`.
  - evidence: test-run pass · `land-base.test.sh, wave-gate-merge.test.sh, gate-scope.test.sh, ticket-lock.test.sh, stop-gate-cycle.test.sh, preflight.test.sh, ticket-header.test.sh` exit 0 · mac - · 959c98e8ed865681d94fb93246ba883a2d050d77
  - evidence: review pass · PR #3578 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Пункт 1: test на stacked PR, на PR, чью base сменили между чтением и merge, и на `worktree.base` вида `origin/release/2.0`.
  - evidence: test-run pass · `bash harness/bin/tests/land-base.test.sh` exit 0 · mac - · 959c98e8ed865681d94fb93246ba883a2d050d77
  - evidence: test-run pass · `bash harness/bin/tests/{land-base,land,wave-gate-merge}.test.sh` exit 0 · mac - · 387f1f942d822638c099937baab2b654b7e4be44
  - evidence: test-run pass · `bash harness/bin/tests/{land-base,land,land-check,wave-gate-merge}.test.sh` exit 0, with a reverted change · mac - · e1c7b25df031a83eb38f31ac9fc67c27ed163b8c
  - evidence: review pass · PR #3578 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0; the other suspicions are in the result section · mac - · 959c98e8ed865681d94fb93246ba883a2d050d77
  - evidence: review pass · PR #3578 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] CI PR-а зелёный на трёх системах.

## Где в коде

- `harness/bin/land`, `harness/bin/ticket`, `harness/bin/preflight`, `harness/hooks/gate.mjs`, `harness/hooks/stop.mjs`

## Итог

Подтвердились все семь пунктов.

1. **PR в другую ветку.** `land` читает `baseRefName` четыре раза: в начале, под lock-ом главной ветки, прямо перед `gh pr merge` и после него.
   - Открытый PR в другую ветку ждёт (`its base is …`, `LAND=unverified`), `--check` отвечает 1. База в ответе `gh` не названа — `--check` отвечает 2.
   - PR, который уже влит в другую ветку, закрывает Ticket, только когда его правка на главной ветке. После review: `land` делает squash, поэтому
     commit ищется в head влитого PR-а этой ветки, на любой глубине stack-а, а после rebase — по самой правке (`git cherry`). Пока тот PR открыт,
     первый ждёт и называет его. Правка не найдена — `LAND=red`. Не прошёл fetch главной ветки или `gh` не дал список PR-ов — unverified, а не red.
     После второго review: правка, которую в той ветке отменил `git revert`, не засчитывается, revert этого revert-а её возвращает, и после rebase тоже.
     Не засчитывается и правка, ни одного файла которой тот PR не принёс. Commit, который называет revert, не найден — unverified.
     PR, влитый merge commit-ом в ветку, которую потом перебазировали, `land` не находит: Ticket закрывают руками.
   - То же для PR с документами и для docs queue. `wave-gate check` убирает PR с другой базой из набора, `wave-gate merge` спрашивает её ещё раз
     перед каждым merge, до трёх раз. Пока ничего не влито, другая база или молчание `gh` дают exit code 3 без `stopped`: тот же набор можно влить позже.
   - Имя главной ветки skill-ы `ship-ticket`, `continuous-audit` и `overnight-fix-loop` берут одной командой `land --main-branch`. Она читает
     `worktree.base` той же функцией `baseBranch`, что `land --check`; `origin/HEAD` и `up/team/main` понимает верно. Функция взята из ветки Ticket-а 526
     буква в букву.
   - `guard.mjs` не менялся: merge PR-а в другую ветку руками он пропускал и пропускает.
2. **Новая папка.** Gate читает её по файлам (`--untracked-files=all`). Предупреждение о длинных файлах смотрит первые 100 и называет остальные одной
   строкой. На 30 000 новых файлов, из них 300 длинных: 24,5 с до правки, 15,3 с после неё ещё без предела в 100.
3. **Две команды `ticket`.** Запись идёт под lock-ом `<файл Ticket-а>.lock` (`lib/write-lock.cjs`), ожидание до 30 с, lock умершего процесса снимается. `show`,
   `mark` и `-n` lock не берут. Имя временного файла содержит pid. `migrate` получил только своё имя временного файла: он меняет старые заголовки,
   которые остальные команды не пишут.
4. **Stop hook без счётчика.** Счётчик не записался — ход не держится, агент один раз слышит, что gate красный. Одноразовые сообщения того же hook-а получили тот же предел:
   без файла отметки они повторялись бы на каждом Stop.
5. **Red после выброшенных правок.** Выбран второй вариант: gate и Stop hook называют выход, `GATE_SCOPE=all`. Снимать red без проверки нельзя: страница
   `gate-and-github.md` говорит, что «nothing ran» его не снимает.
6. **`preflight` и `upstream/main`.** Делается fetch `origin` и remote-а из base. Локальная ветка — имя без remote, подсказки называют этот remote.
7. **`ticket claim` на done.** Отказ для любой ветки, и своей тоже, без `--force`. worfy узнаёт этот отказ и не привязывает Session к Ticket-у
   (`src/shared/binding/signals.ts`); без этой правки отказанный claim считался бы принятым.

Подозрения:

- **Больше 100 check runs на head** — подтверждено, исправлено. `ci-ok` за первой страницей не находился, и PR ждал бы без конца; ложного green не было. Теперь `land` просит check по имени.
- **Путь с пробелом в `preflight`** — подтверждено, исправлено: путь в подсказке `git -C` стоит в кавычках.
- **Зелёный `fast` снимает red от `full`** — подтверждено чтением кода, не исправлено: marker у worktree один. Если держать red до зелёного `full`,
  повтор одних упавших шагов его никогда не снимет. Нужно решение, хранить ли в marker-е Profile и упавшие шаги. Страница `gate-and-github.md` говорит, как есть.
- **`after-compact.mjs` при `parallel: single`** — подтверждено чтением кода, не исправлено: implementer в основном checkout-е получает сводку Epic-а, как Orchestrator. Во входных
  данных hook-а нет признака Subagent-а (так записано в самом hook-е), и отличить их нечем. Роль текст не называет, данные в нём верные.
- **`master` без `origin/HEAD`** — не ошибка: `BLOCKED: no ref origin/main` закреплено test-ом 4c в `preflight.test.sh`; выход — `worktree.base` или
  `layout.repos.<repo>.default_branch` в Profile.

Mutant-ы: каждое новое правило ломалось по одному, около 40, ещё 18 после первого review и 7 после второго, все красные. Живой один: «check без `per_page=100`», он меняет ответ только при 30 и более запусках одного `ci-ok`.
Лишний fetch, который нашёл выживший mutant, удалён.

Не проверено: Windows, zsh и bash 5.2 (test-ы шли на bash 3.2), настоящий `gh`, CI на трёх системах, gate fast.
