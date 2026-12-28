# 585: `bin/verify`, приёмка и git Schedule-ов: мелочи

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `medium`.

## Что случилось

- `harness/bin/verify` отвечает `green` после зелёного `fast` поверх красного `full` на том же commit-е, а приложение и Stop hook показывают красное (ticket 569).
- `harness/skills/owner-check/record.cjs`: если список пунктов изменился между чтением и lock-ом, галочка может лечь на другой пункт.
- `src/main/schedules/run.ts`: пометка «server открыл собственный login человека» одна на все remotes одного запуска. При двух remotes, открытых разным аккаунтам, причина отказа неверна (ticket 578).
- `src/main/autopilot/run.ts`: `closeMarks` идёт раньше `continuedStatuses`; два файла Ticket-а с одним номером читаются по-разному в `closedIn` и `closedLines` (ticket 567).
- `src/main/agent/attachments.ts`: проверку «is not a copy worfy made» не держит ни один test (ticket 568).
- Очередь тяжёлых проверок (ticket 550): готовая строка для `pnpm lint 2>&1 | tail -1` тут же отклоняется правилом о pipe; gate full одного PR через `e2e-lock.cjs` не просит долгого ожидания (`GATE_LONG_WAIT`); значение переменной с необычным знаком в имени (`A-B=…`, `A:=…`) попадает в имя проверки; guard не видит `yarn workspaces run lint`, `corepack pnpm@9 lint`, `vitest run --pool forks`; нет test-а на hook вместе с `GATE_LONG_WAIT=1`.

## Что получает человек

Один ответ «зелёное или красное» везде; отметка владельца стоит на своём пункте.

## Что делаем

1. `verify` читает тот же след красного `full`, что и gate, и отвечает `red` с причиной.
2. Под lock-ом пункт ищется по тексту, а не по номеру; не нашёлся — отказ.
3. Пометка о login-е хранится по имени remote.
4. Порядок и поиск в `run.ts` приведены к одному правилу.
5. Строка в `attachments.ts` убрана или получает test.
6. Готовая строка guard-а проходит и остальные его правила; остальное из списка об очереди исправлено.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; Harness — и shell test.
- [ ] CI PR-а зелёный.
