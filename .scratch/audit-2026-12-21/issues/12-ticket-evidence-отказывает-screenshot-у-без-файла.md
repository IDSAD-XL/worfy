# 12 — `bin/ticket evidence` отказывает screenshot-у, файла которого нет

Type: task
Status: claimed 2026-12-22T02:21Z
Branch: audit-2026-12-21-12
Blocked by: —
Source: [spec.md](../spec.md), раздел «Bin-ы Harness», находка harness-bin-2

Кто: агент. Глубина review — `medium`. Важность: MED.

## Что происходит

- `harness/bin/ticket:988-996` (`checkRefFiles`): `try { isFile = fs.statSync(abs).isFile() } catch { /* not a path to a
  file: a command, a name */ }`. Путь к несуществующему файлу молча выпадает: `evidence-check` его не получает, строка
  evidence пишется.
- Единственное правило screenshot-а (`:305`) требует только `--scrub`. Пункт `## Готово, когда` считается проверенным по
  screenshot-у, которого нет.

## Что делаем

1. Для `kind === "screenshot"` первый путь в обратных кавычках обязан быть существующим обычным файлом (не symbolic
   link); иначе exit 2 с сообщением, какой путь не найден. Образец — `clipSheet` (`:1014`) для video.
2. Другие виды evidence не меняются: для них путь по-прежнему может быть командой или именем.

## Готово, когда

- [ ] Test: `ticket evidence … screenshot` с путём к несуществующему файлу — exit 2, строка не записана.
- [ ] Test: путь к symbolic link — exit 2; к обычному файлу с `--scrub` — exit 0, как сейчас.
- [ ] Прежние случаи `ticket-evidence.test.sh` — без правки ожиданий; gate fast зелёный.

## Тесты

- `harness/bin/tests/ticket-evidence.test.sh` — пункты 1, 2 (extend, рядом с `:246-248`).

## Где в коде

- `harness/bin/ticket` — `checkRefFiles`, правило screenshot-а
- `harness/bin/tests/ticket-evidence.test.sh` — test-ы evidence
