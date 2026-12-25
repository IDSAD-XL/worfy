# 465 — Schedules: сообщение в Session run-а не пропадает, а History называет настоящую причину

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Blocked by: None
Source: остатки review 396 и 430 и scan-а Schedules, 2026-12-24 и 2026-12-25, перечитаны в коде 053d5a4f8; test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Сообщение человека пропадает, когда агент завис.** Человек написал в Session run-а, сообщение встало в очередь, run кончается как Needs you. `giveBack` (`src/main/schedules/run.ts:1715-1725`) сначала забирает очередь (`handOverQueue`), потом ждёт `started.giveBack()`, а это переключение режима прав в процессе агента (`src/main/agent/session.ts:943-953`). Зависший процесс не отвечает никогда, поэтому `finally` с `adoptQueue` не выполняется. Через 60 с run кончается без Session (`run.ts:1339`), очередь в чате пуста, а текст остался только в памяти и пропадает с выходом worfy. По истечении `GIVE_BACK_WAIT_MS` сообщения возвращаются в очередь Session, удержанные для «Send queued», как при отказе. Поздний ответ агента не возвращает их второй раз: одно сообщение не отправляется дважды.
2. **Git молчал до предела времени.** `src/main/schedules/run.ts:166-168`: git, остановленный через 2 минуты без слов в stderr, даёт в History «Error: Command failed: git -c …», то есть команду вместо причины. Три таких отказа ставят Schedule на паузу. Писать, что git не ответил за столько-то минут, какой это был шаг, и что он, возможно, ждал credential helper или ключ. Аргументов команды и адреса с token-ом в тексте нет. Считать ли это сбоем сервера, не меняем: так решено в 430.
3. **«Mac asleep» на Windows.** `src/main/schedules/scheduler.ts:531` и `src/renderer/schedules/words.ts:79`: пропущенная дата на Windows подписана «Missed (1): Mac asleep». Показывать «computer asleep» на всех системах. Значение в файле истории не менять: старые строки должны читаться, а Linked machine может быть другой версии.
4. **Строки истории после смены Project-а.** `src/renderer/schedules/ScheduleHistory.tsx:72-79`, `src/main/schedules/run.ts:1798-1801`: строка run-а не помнит свой Project и берёт нынешний Project Schedule. После смены Project-а «Open session» ищет Session не там, а Remove worktree отвечает «is not a worktree of a scheduled run», и worktree остаётся на диске. Записывать Project в строку run-а; у старой строки без него — как сейчас. Чужой worktree по-прежнему не удаляется (`isRunWorktree` против Project-а строки).

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления. Для 1: `giveBack`, который не отвечает; который отвечает после предела; который отказывает. Во всех случаях сообщение в очереди одно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed tests of 9 files exit 0, 27 mutants red · mac - · eafb7a8cfaf69166832eb103ac06421e5e98d3d7
- [x] Прежние test-ы Schedules зелёные, старая история читается, mutant-ы красные. `docs/features/schedules.md` говорит то же, что код (в том числе строки 183 и 495).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 48 test files of the module exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · eafb7a8cfaf69166832eb103ac06421e5e98d3d7
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3473 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/schedules/run.ts`, `src/main/schedules/scheduler.ts`, `src/shared/schedules/schedule.ts`
- `src/renderer/schedules/words.ts`, `src/renderer/schedules/ScheduleHistory.tsx`
- `test/contract/schedule-run-handover.test.ts`, `test/unit/schedule-run-outcome.test.ts`

`src/main/agent/session.ts` не менять: он занят в 462 и 463.

## Итог

Все четыре пункта подтвердились красными test-ами. Исправлены все четыре.

1. **Сообщение не пропадает.** Агент не ответил на передачу Session за `GIVE_BACK_WAIT_MS` (60 с) — сообщения снова в очереди той же Session, удержаны для
   «Send queued», как при отказе. Поздний ответ всё ещё отдаёт Session человеку, но очередь не трогает: второй копии нет, само сообщение не уходит.
   Исправление целиком в `src/main/schedules/run.ts`, `session.ts` не менялся.
2. **Git молчал.** History говорит «git fetch did not answer in 2 minutes and was stopped (it may have waited for a credential helper or a key)»: шаг, срок и
   вероятная причина, без аргументов команды. Срок тот, который был у команды: у вопроса к серверу 30 с. Если git что-то написал, показаны его слова, как раньше.
   Считается ли это сбоем сервера, не менялось.
3. **«computer asleep»** вместо «Mac asleep» в окне на всех системах. В файле истории значение прежнее.
4. **Project в строке run-а.** Строка запоминает Project, и по нему идут Open Session, ссылки на review, Remove worktree, PR ветки и продолжение run-а после
   рестарта worfy. Старая строка без него берёт нынешний Project Schedule. Чужой worktree по-прежнему не удаляется.

**Следствие пункта 4 для Linked machine.** Строка теперь знает свой Project, поэтому run в Project-е, который открыт только на своей машине, на Linked machine
не показывается: так же, как Schedule такого Project-а. Текст причины маскируется по настройкам Project-а строки.

**После review.** Needs you Schedule, который остановлен после трёх ошибок, больше не показывает причину run-а из другого Project-а: вместо неё «Paused after 3
failed runs», время прежнее. Правило одно для всех окон, в том числе на своей машине; причина остаётся в History. Summary Assistant-а такую причину тоже не
получает. Добавлен test на run, который уже закрывался, когда Schedule получил другой Project и worfy перезапустился.

**Осталось.** Пока идут эти 60 с, очередь в чате пуста, и выход worfy в эту минуту сообщение всё ещё теряет. Assistant читает причину пропущенной даты
из истории как есть, «Mac asleep». Русский перевод `docs/features/ru/schedules.md` не менялся.
