# 538: `land` закрывает только то, что попало в главную ветку; gate видит новые папки

Type: task
Status: open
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
- [ ] Пункт 1: test на stacked PR, на PR, чью base сменили между чтением и merge, и на `worktree.base` вида `origin/release/2.0`.
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
- [ ] CI PR-а зелёный на трёх системах.

## Где в коде

- `harness/bin/land`, `harness/bin/ticket`, `harness/bin/preflight`, `harness/hooks/gate.mjs`, `harness/hooks/stop.mjs`
