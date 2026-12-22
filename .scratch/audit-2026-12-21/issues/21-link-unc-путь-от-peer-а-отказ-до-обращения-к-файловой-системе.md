# 21 — Link: путь UNC от peer-а получает отказ до обращения к файловой системе

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), раздел «Link», находка link-1

Кто: агент. Глубина review — `low`. Важность: LOW (перекрёстная проверка снизила с MED: только для peer-а с доступом на
чтение).

## Что происходит

- `src/main/link/caller.ts:35` — `return realpathSync.native(path)` в `real()`. `insideProjects` (`:124`) зовёт `realInsideProjects`, а тот — `real(path)` (`:50`) для
  пути, который прислал peer (Linked machine); проверки на UNC до этого нет.
- На Windows `realpathSync.native('\\\\host\\share\\x')` обращается к SMB-серверу `host`: компьютер отправляет туда
  NTLM-данные входа. Peer с доступом на чтение может так указать на чужой host.

Linked machine — компьютер того же владельца с выданным доступом; защита — от ошибочного пути, а не от враждебного
peer-а. Поэтому достаточно лексической проверки.

## Что делаем

1. В `real()` (или до него в `realInsideProjects`) на win32 путь, который начинается с `\\` или `//` (включая `\\?\UNC\`),
   получает отказ до любого обращения к файловой системе.
2. На macOS и Linux — без изменений.

## Готово, когда

- [ ] Unit test (platform = win32, fs подменён): путь `\\host\share\a.txt` — отказ, `realpathSync` не вызван.
- [ ] Unit test: путь внутри корня Project на win32 — как сейчас.
- [ ] gate fast зелёный.

## Тесты

- `test/unit/link-caller.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/link/caller.ts` — `real`, `realInsideProjects`, `insideProjects`
- `test/unit/link-caller.test.ts` — test-ы
