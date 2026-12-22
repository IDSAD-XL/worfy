# Code story — audit-2026-12-21 26: Autopilot: продолжение оборванного Run-а проверяет Linked machine и не спорит с Discard

Kind: pr · Epic: audit-2026-12-21 · Ticket: 26 · PR: - · Language: ru

## 1. Что было не так

Run, оборванный restart-ом, продолжался без вопроса, не идёт ли тот же Epic того же репозитория на Linked machine, хотя
обычный старт об этом спрашивает. Пока шли проверки, Linked machine этого Run-а тоже не видела. Кроме того, Discard с
экрана Linked machine мог прийти во время Resume: в Journal вставал `run-stopped discarded`, а Run шёл дальше.

- Требование: [Что происходит](../issues/26-autopilot-продолжение-run-а-проверяет-linked-machine-и-discard.md#что-происходит)

## 2. Вопрос до любой записи

Code: `src/main/autopilot/run.ts:2334-2338` · key lines: 2335, 2336, 2337

```ts
      // Counted among this Machine's runs before anyone is asked, as at a start (start).
      starting.origin = await this.originOf(projectId, checked.root)
      const check = starting.origin === null ? { elsewhere: null, unasked: [] } : await this.checkElsewhere(projectId, ahead, starting.origin)
      if (check.elsewhere !== null && !override) return this.leaveCutOff(projectId, cut, check.elsewhere.message)
      if (this.quitting) return this.leaveCutOff(projectId, cut, QUITTING_MESSAGE)
```

- Что делает: читает origin и сразу ставит его в `starting`, спрашивает остальные Run-ы и при отказе оставляет Run оборванным с текстом отказа. Выход приложения проверяется после вопроса.
- Почему здесь: п. 1 «Что делаем» просит `checkElsewhere` после `originOf` и `leaveCutOff` при отказе. До этой точки в Journal ничего не написано, поэтому поздний Resume остаётся возможен.
- Без него: Wave-ы одного Epic-а уходят на двух машинах сразу.
- Требование: [Что делаем, п. 1](../issues/26-autopilot-продолжение-run-а-проверяет-linked-machine-и-discard.md#что-делаем)
- Риски и пробелы test-ов: Linked machine, которая не ответила, не держит Run, как и при старте; две машины, продолжающие одновременно, могут обе получить отказ. Ответ Linked machine изображён подменой `linkedRuns`, двух настоящих машин в test-е нет.

## 3. О каких Epic-ах спрашивать и кого не держать

Code: `src/main/autopilot/run.ts:2320-2325` · key lines: 2320, 2323

```ts
    const ahead = queue.slice(index)
    const startedLine = cut.events.find((event): event is Extract<JournalEvent, { kind: 'run-started' }> => event.kind === 'run-started')
    // "Start anyway" holds for the whole run, its continuations included.
    const override = startedLine?.override === true
    const starting = { epic: checkpoint.epic, origin: null as string | null }
    this.starting.set(projectId, starting)
```

- Что делает: берёт текущий Epic и те, что впереди в очереди, и узнаёт из `run-started`, стартовал ли Run через «Start anyway».
- Почему здесь: `queue.slice(index)` назван в п. 1 «Что делаем». Про `override` Ticket молчит; `docs/features/autopilot.md` говорит, что «Start anyway» действует на весь Run, а продолжение — тот же Run.
- Без него: Run, который человек сознательно пустил рядом с другим, после restart-а получал бы отказ, и пройти его было бы нечем: у Resume нет «Start anyway».
- Требование: [Что делаем, п. 1](../issues/26-autopilot-продолжение-run-а-проверяет-linked-machine-и-discard.md#что-делаем)
- Риски и пробелы test-ов: `run-started` хранит `override`, только если старт действительно прошёл мимо другого Run-а; иначе продолжение спрашивает как обычно.

## 4. Discard и Resume исключают друг друга

Code: `src/main/autopilot/run.ts:2199-2205` · key lines: 2199, 2200, 2205

```ts
    if (this.starting.has(projectId)) throw new Error(beingResumed(cut.checkpoint.epic))
    if (cut.discarding === true) throw new Error(beingDiscarded(cut.checkpoint.epic))
    cut.discarding = true
    try {
      return await this.discard(projectId, cut)
    } finally {
      cut.discarding = false
```

- Что делает: отказывает Discard, пока Run проходит проверки продолжения, и второй Discard, пока идёт первый. Отметка `discarding` снимается и после неудачи; по ней же `continueRun` отказывает Resume.
- Почему здесь: отказ при `starting` — п. 2 «Что делаем». Вторая половина сделана иначе: сверка `cutOffs.get(projectId) === cut` отказала бы продолжению при старте приложения, где Run в `cutOffs` ещё не лежит, и не поймала бы Discard, который уже пишет в Journal.
- Без него: Journal получает `run-stopped discarded` и `run-continued` в любом порядке, а Wave-ы идут.
- Требование: [Что делаем, п. 2](../issues/26-autopilot-продолжение-run-а-проверяет-linked-machine-и-discard.md#что-делаем)
- Риски и пробелы test-ов: вызывающий получает ошибку, а не состояние; как её показывает renderer, здесь не проверялось.

## 5. Test держит Resume на середине

Code: `test/contract/autopilot-faults-restart.test.ts:842-849` · key lines: 845, 849

```ts
    const workflow = holdWorkflow(deps)
    const resumed = autopilot.resumeCutOff(PROJECT)
    await workflow.reading
    const discarded = await autopilot.discardCutOff(PROJECT).catch((error: unknown) => error)
    workflow.release()
    expect(await resumed).toMatchObject({ status: 'running' })
    await goesOn(h, autopilot)
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-force-stop' }])
```

- Что делает: останавливает Resume на чтении workflow, просит Discard и отпускает. Run идёт дальше, и его единственный `run-stopped` — от Force stop самого test-а.
- Почему здесь: файл назван в «Тесты»; порядок событий задан ожиданием, а не временем.
- Без него: гонку видно только при двух экранах на одном Run-е.
- Требование: [Готово, когда](../issues/26-autopilot-продолжение-run-а-проверяет-linked-machine-и-discard.md#готово-когда)
- Риски и пробелы test-ов: Discard приходит в одной точке проверок; остальные точки закрыты тем же `starting`.

## 6. Что сознательно не меняли

- Отказ после `run-continued` (Run ждал занятый Orchestrator, и его проверки прошли заново): как раньше, `run-stopped` с `start-refused`. Такой Run уже продолжен.
- Одновременное продолжение на двух машинах: правило то же, что у старта.
- `dropQueuedWave` и prompt-ы Run-а: это worfy-polish 279.

## 7. Как проверено

- До правки семь новых test-ов — exit 1: Run продолжался (`running`) при том же Epic-е на Linked machine, а Discard во время Resume давал в Journal два `run-stopped`.
- `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` — exit 0.
- 53 файла test-ов Autopilot и тех, кто им пользуется, — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — в описании PR.
- 14 mutant-ов в `run.ts` — каждый exit 1; `run.override` сначала выжил, под него добавлен случай с занятым Orchestrator-ом.
- `gate fast` не запускался: полный набор гоняет CI.

## Проверить себя

### 1. Почему отказ не мешает нажать Resume позже?
Ответ: он приходит до открытия Journal и до `run-continued`. Run остаётся в `cutOffs` с текстом отказа, а запись в `starting` снимает `finally`.
Строки: `src/main/autopilot/run.ts:2334-2338`

### 2. Почему одной сверки `cutOffs.get(projectId) === cut` мало?
Ответ: Discard убирает Run из `cutOffs` только после записи в Journal. Пока он пишет, сверка прошла бы, и `run-continued` лёг бы рядом с `run-stopped discarded`. Отметка `discarding` стоит с самого начала Discard.
Строки: `src/main/autopilot/run.ts:2199-2205`

### 3. Что будет, если две машины продолжат один Epic в один момент?
Ответ: каждая ставит origin до вопроса, поэтому обе видят друг друга и могут обе получить отказ. Обе вместе пойдут, только если одна не ответила другой.
Строки: `src/main/autopilot/run.ts:2334-2338`
