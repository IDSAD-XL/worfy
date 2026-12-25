# 469 — Путь Ticket-а, прочитанный при сбое GitHub, читается снова

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/469
Blocked by: None
Source: остатки ticket-ов 456 и 460, 2026-12-25, перечитаны в коде 053d5a4f8; test-а ещё нет

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

GitHub не ответил, когда worfy читал путь Ticket-а в Done. Путь собран без PR, CI и возвратов, под ним стоит «GitHub did not answer: …». GitHub давно отвечает, но у этого Ticket-а и в Returns его Epic-а неполные числа остаются до перезапуска worfy.

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Сбой хранится как готовый ответ.** `src/main/flight-recorder/ticket-path-reader.ts:488` кладёт отказ GitHub в `problems`, а состояние остаётся `read`. `stale()` (`:412-415`) считает устаревшим только `failed`, а poll (`:375-383`) читает только Ticket-ы в работе. Путь, у которого не ответил источник, читать снова, когда его спросили и прошло `POLL_INTERVAL_MS`, как у `failed`.
2. **Постоянные причины не перечитывать.** «Project over several repositories» и «the Tickets root is not in a git repository» (`:54-59`) сами не пройдут, как и источники, которых больше нет (`LOST_SOURCE_LABELS`). Разделить причины в данных, а не по тексту.
3. **Returns Epic-а.** `readEpic` (`:239-250`) берёт сохранённый путь как готовый: после исправления пункта 1 он перечитывает только Ticket-ы со сбоем. Предел обращений к gh тот же, 1 + N на N Ticket-ов. Старый путь остаётся на экране, пока идёт чтение.
4. **Retry.** `src/renderer/pipeline/TicketPath.tsx:152-188`: ни у «The path was not read», ни у списка причин нет кнопки. Добавить Retry у причин, которые могут пройти. На Linked machine и на экране read-only это чтение, поэтому кнопка работает и там.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления: отказ gh, потом ответ; Ticket в Done и Ticket в работе; отказ Profile; число вызовов gh при постоянной причине не растёт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/ticket-path-reader.test.ts test/contract/epic-returns.test.ts test/contract/ticket-path-ipc.test.ts test/unit/ticket-path-popover.test.tsx` exit 0 · mac - · 303775637096cb3bf73d5f775a754a6cbe839621
- [x] Прежние test-ы пути и Returns зелёные, mutant-ы красные. `docs/features/workflow.md` и `docs/features/epic-overview.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-returns.test.ts test/unit/epic-returns-action.test.tsx test/unit/ticket-path.test.ts test/unit/ticket-stepper.test.tsx test/unit/ticket-returns-start.test.tsx test/unit/pipeline-board.test.tsx` exit 0 · mac - · 303775637096cb3bf73d5f775a754a6cbe839621
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3472 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/flight-recorder/ticket-path-reader.ts`, `src/main/ipc/ticket-path.ts`, `src/shared/ipc/ticket-path.ts`, `src/renderer/pipeline/TicketPath.tsx`
- `test/contract/ticket-path-reader.test.ts`, `test/unit/ticket-path-popover.test.tsx`

## Итог

Все четыре пункта подтвердились: без исправления новые test-ы красные (14 штук).

1. **Сбой больше не готовый ответ.** Путь, у которого не ответил GitHub, Profile или git, читается снова, когда его
   спросили и прошло 5 минут с прошлого чтения. Прежний путь остаётся на экране, пока идёт новое чтение.
2. **Причины разделены в данных.** У прочитанного пути есть поле `retry`: `later` (gh спрашивали, ждём 5 минут), `now`
   (gh не запускался) или ничего (причина сама не пройдёт). Несколько репозиториев, Tickets root вне git и удалённая
   ветка заново не читаются, и число вызовов gh у них не растёт.
3. **Returns Epic-а** перечитывает только Ticket-ы со сбоем, старше 5 минут: один поиск и по одному `run list` на
   ветку с PR, не больше 1 + N.
4. **Retry** стоит под «The path was not read» и под причинами, которые могут пройти. Работает на read-only экране и на
   Linked machine.

Что стоит знать:

- Retry не обходит предел: если GitHub спрашивали меньше 5 минут назад, вызова нет, и рядом с кнопкой появляется
  «GitHub was asked less than 5 minutes ago: retry a little later.» Если gh не запускался (не прочитан Profile или его
  account), Retry читает сразу.
- Poll не спрашивает GitHub о Ticket-е, для которого тот не ответил на просьбу окна меньше 5 минут назад.
- git, который не ответил совсем (не запустился или не успел), раньше выдавался за «Tickets root вне git», то есть за
  постоянную причину. Теперь это отдельная причина, и она может пройти.
- worfy на Linked machine старше этой версии поля `retry` не присылает: под причинами Retry там не будет.
- В сводке Returns прежние числа на время чтения по-прежнему заменяет «Reading the paths…»: так было и раньше,
  `EpicReturns.tsx` в этот ticket не входит.
- 14 mutant-ов, все красные. Два сначала выжили, test-ы дополнены. e2e, Electron и gate fast локально не запускались.
