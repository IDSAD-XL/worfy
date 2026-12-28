# 567: Autopilot: Cancel после «Start now» бережёт ход человека, и пять мелких остатков 535

Type: task
Status: open
Blocked by: 535
Source: review worfy-polish/535 (PR #3573), находки уровня low двух reviewer-ов, 2026-12-28

Кто: агент. Глубина review — `medium`. Номера строк — по head-у `920f17ed0`.

## Что делаем

1. Cancel или Force stop из другого окна, пока «Start now» второй раз спрашивает Vendor (`src/main/autopilot/run.ts:2048`, `src/main/agent/orchestrator.ts:637`): ход человека и его фоновые задачи остаются, run кончается `start-cancelled`. Отмену спрашиваем прямо перед `halt`.
2. Собственная уборка очереди (`run.ts:4872`, `:4848`) не считается действием человека: свои id уходят из `run.waiting` до `removeQueued`.
3. Пометка Unknown side effects уходит, когда Ticket закрыт (`done`), и в памяти (`run.ts:1015`, `:1794`), и при чтении журналов (`checkpoint.ts`).
4. Граница 30 журналов (`src/main/autopilot/journal.ts:323`): отменённые и отклонённые старты в счёт не идут; последний run каждого Epic читается всегда, поэтому кнопка обещает ровно то, что сделает run.
5. Test-ы на правила, которые сейчас ничто не держит: `run.ts:4843-4861` (живая фоновая задача, graceful Stop, убранное сообщение gate queue, `requestStop` до чтений конца), `:2031` (Force stop во время проверок старта), `:4851`, `:2709` (Discard оборванного B), `:1797`, `:2299`, `:1010`.

## Готово, когда

- [ ] Пункты 1–4: test на каждый, красный на коде 535.
- [ ] Пункт 5: на каждое правило test, который краснеет без него; мутанты перечислены в «Итог».
- [ ] `docs/features/autopilot.md:80` и русская страница верны. CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `journal.ts`, `checkpoint.ts`; `src/main/agent/orchestrator.ts`
- test-ы: `test/unit/autopilot-run.test.ts`, `autopilot-checkpoint.test.ts`, `test/contract/autopilot-epics-left.test.ts`, `autopilot-faults-process.test.ts`
