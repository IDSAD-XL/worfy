# 21 — Link: путь UNC от peer-а получает отказ до обращения к файловой системе

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-21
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-caller.test.ts` exit 0; without the check exit 1 · mac - · 6c8658d6f27971f3187ca2164135574720878a0d
  - evidence: review pass · PR #3238 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Unit test: путь внутри корня Project на win32 — как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-caller.test.ts` exit 0 · mac - · 6c8658d6f27971f3187ca2164135574720878a0d
  - evidence: review pass · PR #3238 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный.

## Тесты

- `test/unit/link-caller.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/link/caller.ts` — `real`, `realInsideProjects`, `insideProjects`
- `test/unit/link-caller.test.ts` — test-ы

## Итог

- `realInsideProjects` на win32 сначала судит путь по тексту (`offTheMachine`): share или device path вне Project-ов
  получает отказ, `realpath` и `lstat` по нему не вызываются. Правило не новое: `walkLinksSync` из
  `src/main/remote-links.ts`, без чтения ссылок. Оно же покрывает `//host/…`, смешанные слэши, `\\?\UNC\`, `\\.\` и `\??\`.
- Отступление от буквы п. 1: отказ получает не любой `\\…`, а только путь вне Project-ов. Project на share или на
  подключённом диске (`Z:`, его realpath — UNC) работал раньше и работает дальше. Поэтому до отказа `realpath` может быть
  вызван для корней самих Project-ов, но не для пути peer-а; test проверяет именно это.
- `\\?\C:\…` называет локальный диск и проходит, как раньше. Тот же prefix вместе с `..` теперь получает отказ: Windows и
  `path.win32` читают такой путь по-разному.
- Ссылка внутри Project-а, которая ведёт на share, здесь не проверяется: Ticket просит лексическую проверку.
- `gate fast` локально не запускался (указание к Wave): полный набор test-ов — в CI.
- Ветка — `audit-2026-12-21-21`: имя `audit-2026-12-21/21` git не создаёт, пока есть ветка `audit-2026-12-21`.
