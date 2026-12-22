# 12 — `bin/ticket evidence` отказывает screenshot-у, файла которого нет

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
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
  - evidence: test-run pass · `bash harness/bin/tests/ticket-evidence.test.sh` exit 0; before the fix the same cases exit 1 · mac - · 4c14a6191424cdd5064889910e84967536abc7d7
  - evidence: review pass · PR #3227 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: путь к symbolic link — exit 2; к обычному файлу с `--scrub` — exit 0, как сейчас.
  - evidence: test-run pass · `bash harness/bin/tests/ticket-evidence.test.sh` exit 0 · mac - · 4c14a6191424cdd5064889910e84967536abc7d7
  - evidence: review pass · PR #3227 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Прежние случаи `ticket-evidence.test.sh` — без правки ожиданий; gate fast зелёный.

## Тесты

- `harness/bin/tests/ticket-evidence.test.sh` — пункты 1, 2 (extend, рядом с `:246-248`).

## Где в коде

- `harness/bin/ticket` — `checkRefFiles`, правило screenshot-а
- `harness/bin/tests/ticket-evidence.test.sh` — test-ы evidence

## Итог

- `bin/ticket evidence … screenshot`: первый путь в обратных кавычках обязан быть файлом, который есть, и не symbolic
  link; иначе exit 2, строка не записана, сообщение называет путь. Папка — тоже отказ. Проверка идёт и в Silent mode, и
  с `-n`, как у `video`.
- Ref без обратных кавычек (URL, слова) принимается, как раньше: это прежний случай `ticket-evidence.test.sh`. Поэтому
  путь, написанный без кавычек, по-прежнему не проверяется.
- Команда или имя в кавычках после пути к файлу разрешены; проверяется только первый путь, как у `video`.
- Проверяется только новая строка. Строки в старых Ticket-ах читаются тем же кодом, что и раньше.
- Под новый отказ приведены skill `ship-ticket` (`step-6-manual-gui-checks.md`, `implementer-finish.md`),
  `harness/bin/TICKETS.md` и `docs/features/evidence.md`.
- Ветка — `audit-2026-12-21-12`: имя `audit-2026-12-21/12` git не создаёт, пока есть ветка `audit-2026-12-21`.
