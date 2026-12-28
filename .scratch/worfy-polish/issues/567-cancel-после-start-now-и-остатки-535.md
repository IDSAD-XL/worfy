# 567: Autopilot: Cancel после «Start now» бережёт ход человека, и пять мелких остатков 535

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-run.test.ts test/unit/autopilot-checkpoint.test.ts test/contract/autopilot-wait.test.ts test/contract/autopilot-epics-left.test.ts` exit 0; exit 1 on the code before · mac - · 459f8d2630a051a1b7e61f0fbb8719ac2888db4d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-run.test.ts test/unit/autopilot-checkpoint.test.ts test/unit/asks.test.ts test/contract/autopilot-wiring.test.ts` exit 0; exit 1 on the code before the review · mac - · 1de65465cfbe92f7ede4acb81fa3d0b0fd4d456a
  - evidence: review pass · PR #3614 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Пункт 5: на каждое правило test, который краснеет без него; мутанты перечислены в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-run.test.ts test/contract/autopilot-epics-left.test.ts` exit 0; the mutants of the rules exit 1 · mac - · 459f8d2630a051a1b7e61f0fbb8719ac2888db4d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-run.test.ts test/contract/autopilot-epics-left.test.ts` exit 0; the mutants of the rules exit 1 · mac - · 1de65465cfbe92f7ede4acb81fa3d0b0fd4d456a
  - evidence: review pass · PR #3614 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] `docs/features/autopilot.md:80` и русская страница верны. CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `journal.ts`, `checkpoint.ts`; `src/main/agent/orchestrator.ts`
- test-ы: `test/unit/autopilot-run.test.ts`, `autopilot-checkpoint.test.ts`, `test/contract/autopilot-epics-left.test.ts`, `autopilot-faults-process.test.ts`

## Итог

Пункты 1–5 сделаны. Пункт 4 сделан иначе, чем предложено; почему — ниже.

1. **Cancel после Start now.** `takeNow` получил вопрос «продолжать?» и задаёт его прямо перед прерыванием, без единого `await` между ними. На «нет» он ничего не трогает: ход человека,
   его фоновые задачи и очередь остаются, run заканчивается `start-cancelled`. Если Vendor после Cancel отказал, причина тоже `start-cancelled`. Если
   ход уже прерван, а новый процесс не запустился, это `start-refused` с текстом ошибки, даже после Cancel. Прежний run, который ещё ждёт свои фоновые задачи, уступает место и своё правило
   Auto-approval только после ответа «да»: отменённый Start now его не обрывает. При выходе из worfy ответ тоже «нет».
2. **Своя уборка очереди.** id уходит из `run.waiting` до `removeQueued`. До правки run с gate queue заканчивался `no-ready-wave`, пока ход gate queue ещё шёл.
3. **Пометка Unknown side effects.** Её снимает строка `ticket-status` с `done`: в памяти, при чтении журналов и на любом Epic. Если Ticket закрыли, когда run не шёл, строку пишет старт
   следующего run-а. Resume и Discard не дают новой пометки Ticket-у, который уже закрыт.
   «Закрыт» здесь — то, что считает закрытым сам Autopilot (`isDone`): `done` только в невлитой ветке пометку не снимает. Такая строка журнала несёт `inBranch`, а после merge идёт ещё одна `done`.
   «Needs you» не спрашивает о вызовах закрытого Ticket ни после остановки run-а, ни после запуска worfy.
4. **Граница 30 журналов.** Её больше нет: старт читает журналы всех run-ов Project-а (`readPastRuns`). Предложенное правило «30 без отменённых и последний run каждого Epic» не держит
   обещание кнопки: последним run-ом Epic может быть отменённый старт или run по названным Tickets, а остаток записан в более раннем журнале. Пометка и вовсе живёт, пока её не проверят.
   `listRuns` и раньше читал и разбирал каждый файл, теперь это делается один раз вместо двух. Оценка длительности Wave по-прежнему берёт 30 последних run-ов.
5. **Правила без test-ов** получили test-ы, мутанты перечислены ниже.

Что стоит знать:

- **I3 с этой правкой держится, но с двумя новыми исключениями,** оба только для Ticket с пометкой. Run может один раз, сразу после `run-started`, написать `done`: эта смена статуса случилась до него.
  И второй раз `done` после `done` с `inBranch`, когда ветку влили. Для Ticket без пометки такая строка по-прежнему нарушение. I10 считает `done` концом пометки. I3 различает Tickets по номеру без Epic, как и раньше.
- После остановки run-а состояние держит пометку закрытого Ticket до следующего старта, но человеку она не показывается: карточка и toast смотрят, в работе ли Ticket, а «Needs you» — закрыт ли он.
  Если такой Ticket снова открыть до старта, пометка вернётся.
- 500 журналов по 1 МБ читаются столько же, сколько раньше, но занимают вдвое больше памяти: 1.6 ГБ вместо 0.76 (измерил reviewer). Читать их по одному — другая форма `pastRuns` для всех, кто её
  вызывает; здесь не сделано.

qmd нашёл: ADR-0099 (run ждёт Orchestrator; Cancel не трогает ход, очередь и задачи человека), ADR-0051 (после graceful Stop Tickets остаются человеку), Ticket 07 Epic-а
worfy-autopilot-queue и Ticket 535. Правка им не противоречит, ADR не менялся.

Test-ы пунктов 1–4 на коде `main` до правки красные (25 упавших в четырёх файлах), с правкой зелёные.

Мутанты первого круга: 26, все красные. Каждый — одно правило в коде, убранное или вывернутое.

- Пункт 5, `run.ts`, `messageRemoved`: живая фоновая задача; graceful Stop; убранное сообщение gate queue; `requestStop` до чтений конца; claims, которых watch ещё не видел. Force stop во время
  проверок старта (`begin`). Discard оборванного run-а другого Epic (`rememberLeft`). Checked, include во время старта другого Epic (`checkedAtStart`) и перед следующим Epic очереди. Пометки и
  неизвестные claims чужого Epic (`readLeft`).
- Пункт 1: вопрос без Stop; без Force stop; отказ Vendor после Cancel; `takeNow` без вопроса; прежний run уступает до вопроса.
- Пункт 2: id остаётся в `run.waiting`.
- Пункт 3: `statusChanges`; watch; watch и в конце Wave; после ожидания Orchestrator; следующий Epic очереди; строки старта; `freshMarks`; `checkpoint.ts`.
- Пункт 4: только 30 журналов.

Один мутант сначала выжил: «watch и в конце Wave», он писал строку `done` дважды. Для него добавлен test.

Второй круг, после review: 13 мутантов, все красные. Вопрос «Needs you» о закрытом Ticket и о `done` в ветке (`asks.ts`); приложение читает 30 журналов (`ipc/autopilot.ts`); отказ после прерывания и до него;
правило Auto-approval до вопроса и без него; выход из worfy в `goOn` и после него; `done` в ветке при снятии пометки, в строке журнала и в `checkpoint.ts`; вторая строка после merge. Мутант
«выход после `goOn`» сначала выжил, для него добавлен test.

Не запускались: gate fast и весь набор test-ов (на этом Mac запрещены, решает CI), e2e, окно приложения, Windows, Linked machine, настоящий Vendor.
