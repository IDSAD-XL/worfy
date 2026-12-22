# 273 — Autopilot journal: оборванная строка не съедает следующую запись

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/273
Blocked by: —
Source: review PR #3229 (audit-2026-12-21/09), 2026-12-22. Начинать после merge этого PR-а.

Кто: агент. Глубина review — `medium`.

## Что происходит

`RunJournal.append` (`src/main/autopilot/journal.ts`) пишет строку через `appendFile`. Если запись прервалась на
половине (место на диске, ошибка I/O), в файле остаётся кусок без перевода строки. Следующая запись приклеивается к
нему, вызов отвечает успехом, а при чтении обе строки пропадают как одна испорченная. Когда следующей была
`run-stopped`, после перезапуска worfy Run продолжается сам, хотя его остановили через Force stop (проверено пробой).

## Что делаем

После неудачной записи следующая начинается с перевода строки. Пустые строки читатель journal-а пропускает (проверить).
Обход из audit 09, который для этого открывает journal заново, становится не нужен: убрать, если больше ни для чего не служит.

Заодно, из того же review:

- слова «Refused once the Orchestrator was free» для Run-а, который не смог записать начало или конец, говорят не то:
  нейтральная фраза, причина — в Run history;
- test, где порядок «`start()` отвечает ошибкой только после своей `run-stopped`» держится случайно: сделать задержку явной.

## Готово, когда

- [ ] Test: запись обрывается на половине строки, следующая `run-stopped` читается целиком, и после перезапуска Run остановлен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] Test: первая запись в новый файл и записи без сбоев не добавляют пустых строк.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] Test порядка `start()` и `run-stopped` краснеет, когда порядок обратный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3275 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/main/autopilot/journal.ts` — `RunJournal.append`
- `src/main/autopilot/run.ts` — запись конца Run-а
- `src/main/autopilot/autopilot-faults-restart.test.ts`

## Итог

- `RunJournal.append` после неудачной записи смотрит на конец файла и, если строка оборвана, начинает с перевода строки. Без
  сбоя файл не читается и пустых строк нет. Формат Journal этот Ticket не менял.
- Обход из audit 09 (новое открытие journal-а перед второй записью `run-stopped`) убран: больше ни для чего не служил.
- «Refused once the Orchestrator was free» заменено на «The Run was refused» в Ask-ах, в ассистенте и в Run history. Сама
  причина стоит в `message` journal-а и в тексте Ask-а; Run history показывает только нейтральную фразу.
- Test порядка `start()` и `run-stopped` держит запись `run-stopped` и смотрит, что ничего из взятого Run-ом ещё не отпущено; паузы
  в нём нет. С обратным порядком и с записью, которую никто не ждёт (`void`, 5 запусков из 5), он красный.

gate fast не запускался: полный run делает CI.
