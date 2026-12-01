# Code story — worfy-perf 03: Watchdog main thread: блоки > 200 ms в локальный log, число по дням в Settings → Diagnostics

Kind: pr · Epic: worfy-perf · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

О паузе main process worfy никто не узнавал, пока её не заметил владелец: снимки `sample` пришлось снимать руками, общего
log-а не было, раздела Settings → Diagnostics не было. По снимкам блок в 6 s начинался в callback-е `fs.stat`, то есть
после `await` какой-то задачи, и без метки, которая идёт через `await`, по log-у нельзя было бы понять, чья это задача.

- Требование: [Что происходит](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#что-происходит)

## 2. Метка задачи — store `AsyncLocalStorage` и своя рамка синхронной части

Code: `src/main/perf/watchdog.ts:58-69` · key lines: 60, 63, 65, 67

```ts
export function runLabelled<R>(label: string, task: () => R): R {
  const frames = running
  if (frames === undefined) return tasks.run(label, task)
  // The synchronous part is a frame of its own: the callback it runs in began without the label (a timer whose
  // function is labelled(), an IPC call Electron makes from native code outside any callback).
  const id = frames.enter(label)
  try {
    return tasks.run(label, task)
  } finally {
    frames.leave(id)
  }
}
```

- Что делает: запускает задачу в store `AsyncLocalStorage` с меткой; store идёт за задачей в callback-и файловых
  операций, продолжения promise-ов и таймеры, которые она ставит. Пока watchdog работает, синхронная часть задачи
  меряется ещё и как отдельная рамка.
- Почему здесь: Ticket и spec («Метка задачи watchdog-а») требуют `AsyncLocalStorage` или равный механизм: обёртка
  «метка на входе, снятие на выходе» покрыла бы только синхронную часть. Рамка нужна, потому что callback, в котором
  идёт `labelled(...)`-функция таймера, начался без метки: hook видит store только в начале callback-а.
- Без него: блок в callback-е `fs.stat` после `await` писался бы как `unknown`; таймер, обёрнутый `labelled`, тоже
  писался бы `unknown` (этот test был красным до рамки).
- Требование: [Что строить, пункт 2](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#что-строить)
- Риски и пробелы test-ов: watchdog один на процесс (`running`); второй `startWatchdog` перехватывает рамки. В
  приложении он запускается один раз, test-ы останавливают свой в `afterEach`.

## 3. Какой callback держал поток — `before`/`after` и только своё время

Code: `src/main/perf/watchdog.ts:247-279` · key lines: 249, 251, 262, 264, 265, 266, 277

```ts
  const enter = (id: number, label: string | undefined): void => {
    ids.push(id)
    starts.push(clock())
    labels.push(label)
    nested.push(0)
  }
  const leave = (id: number): void => {
    // An exception can end callbacks without their `after`; the frames above this one are gone with them.
    let top = ids.length - 1
    if (ids[top] !== id) {
      top = ids.lastIndexOf(id)
      if (top < 0) return
    }
    const start = starts[top]!
    const label = labels[top]
    const own = clock() - start - nested[top]!
    ids.length = starts.length = labels.length = nested.length = top
    if (own <= threshold) return
    seen.push({ at: wallNow() - (clock() - start), label: label ?? UNKNOWN_TASK, ms: Math.round(own) })
    if (top > 0) nested[top - 1] = nested[top - 1]! + own
  }
  const frames: Frames = {
    enter(label) {
      const id = nextTaskId--
      enter(id, label)
      return id
    },
    leave,
  }
  const hook = createHook({
    before: (asyncId) => enter(asyncId, tasks.getStore()),
    after: leave,
  })
```

- Что делает: `before` кладёт в стек id callback-а, время и метку из store; `after` снимает рамку и считает её
  собственное время — без уже записанных блоков вложенных рамок. Больше 200 ms — блок с меткой или `unknown`
  сохраняется до tick-а.
- Почему здесь: Ticket, пункт 2: «watchdog узнаёт по началу и концу callback-а (например, async_hooks before/after)».
  До кода проверено под Node Electron 44, что `getStore()` в `before` отдаёт store именно того callback-а.
- Без него: один долгий callback внутри другого писался бы дважды; `after`, который не пришёл из-за исключения,
  ломал бы стек — поэтому поиск рамки по id (`lastIndexOf`).
- Требование: [Готово, когда, пункт 3](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#готово-когда)
- Риски и пробелы test-ов: hook меряет и каждое продолжение promise-а: `await` стоит 0,22–0,25 µs вместо 0,015 µs (сам
  модуль, 10⁶ `await`, Mac под нагрузкой; ревьюер на более загруженной машине намерил до 0,75 µs). На пустом цикле p99 не изменился (разница ≤ 0,03 ms). Дешёвый вариант `trackPromises: false` описан в
  «Итог» тикета. Test на `after` без пары нет.

## 4. Tick: одна гистограмма, один таймер, запись только при блоке

Code: `src/main/perf/watchdog.ts:281-295` · key lines: 284, 285, 292, 293, 294

```ts
  const tick = (): void => {
    const longest = histogram.max / 1e6
    histogram.reset()
    const cpuNow = cpuTime()
    const cpuSpent = cpuNow - cpuAtTick
    cpuAtTick = cpuNow
    // shortcut: a block the hook missed is dropped when the hook kept another one in the same second; when the log shows
    // many `unknown` gaps next to labelled blocks, keep the histogram's samples per callback instead.
    // shortcut: CPU time is the whole process's, and a block outside any callback that waited on a synchronous call
    // spends little of it, so such a block is dropped; when the owner sees stalls the log does not have, compare the
    // main thread's own CPU time instead.
    const unseen = seen.length === 0 && longest > threshold && longest <= MAX_UNSEEN_BLOCK_MS && cpuSpent >= longest * UNSEEN_BLOCK_CPU_SHARE
    if (unseen) seen.push({ at: wallNow() - longest, label: UNKNOWN_TASK, ms: Math.round(longest) })
    for (const block of seen.splice(0)) options.write(block)
  }
```

- Что делает: раз в секунду пишет блоки, которые сохранил hook. Если hook ничего не сохранил, а гистограмма
  `monitorEventLoopDelay` видела задержку больше 200 ms, пишет её одним блоком `unknown` — только когда процесс за этот
  tick потратил не меньше половины её длины в CPU-времени и задержка не длиннее 10 s (раунд 1 ревью).
- Почему здесь: Ticket, пункт 4: «одна гистограмма и один таймер, без записи, пока блоков нет». Гистограмма ловит
  JavaScript, который Electron вызывает из native-кода вне любого callback-а: его hook не видит.
- Без него: такой блок не попал бы в log совсем.
- Требование: [Что строить, пункт 4](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#что-строить)
- Риски и пробелы test-ов: `shortcut:` — блок, которого hook не видел, теряется, если в ту же секунду hook сохранил
  другой. Второй `shortcut:` — блок вне callback-ов, который ждал синхронного вызова и мало потратил CPU, тоже теряется.
  CPU-время всего процесса: worker-ы, занятые во время App Nap, могут дать ложный блок — не измерено.

## 5. Вызов IPC идёт под именем канала

Code: `src/main/ipc/index.ts:169-169` · key lines: 169

```ts
  return (event: IpcMainInvokeEvent, input: unknown): Promise<IpcResult<unknown>> => runLabelled(channel.name, () => call(event, input))
```

- Что делает: общая обёртка всех обработчиков IPC запускает вызов в `runLabelled` с именем канала; метка идёт через
  `await safeParseAsync` в сам обработчик и во всё, что он ждёт.
- Почему здесь: Ticket называет `src/main/ipc/index.ts`: «обработчики IPC обёрнуты уже в одном месте, метка — имя
  канала».
- Без него: блоки `claudeHome.subagents`, `bindings.signals`, `registry.sessions` из «Проблемы» spec-а были бы
  `unknown` (mutant без обёртки — красный).
- Требование: [Готово, когда, пункт 2](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#готово-когда)
- Риски и пробелы test-ов: пять таймеров и наблюдатель docs из «Проблемы» помечены одной строкой `labelled(...)`
  каждый; test-а на каждую из пяти строк нет, механизм проверен test-ом таймера.

## 6. Папка log-а открывается по пути, который знает main

Code: `src/main/ipc/diagnostics.ts:21-26` · key lines: 23, 24, 25

```ts
    defineHandler(diagnosticsOpenFolder, async () => {
      const dir = deps.dir()
      await mkdir(dir, { recursive: true })
      const problem = await deps.openFolder(dir)
      if (problem !== '') throw new Error(problem)
    }),
```

- Что делает: «Open log folder» создаёт `<папка данных>/diagnostics` и открывает её; отказ системы становится ошибкой
  канала, раздел показывает её.
- Почему здесь: Ticket, пункт 5: «Кнопка открывает папку log-а в Finder». Путь не приходит из окна: канал `local`,
  без входа.
- Без него: до первого блока папки нет, и `shell.openPath` ответил бы ошибкой.
- Требование: [Что строить, пункт 5](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#что-строить)
- Риски и пробелы test-ов: сам `shell.openPath` в test-ах не вызывается — проверено, что раздел зовёт канал и
  показывает отказ. Ручной пункт тикета — владельцу на Stable.

## 7. Rework, раунд 1: остановленный процесс — не блок

Code: `src/main/perf/watchdog.ts:281-293` · key lines: 285, 292, 293

```ts
  const tick = (): void => {
    const longest = histogram.max / 1e6
    histogram.reset()
    const cpuNow = cpuTime()
    const cpuSpent = cpuNow - cpuAtTick
    cpuAtTick = cpuNow
    // shortcut: a block the hook missed is dropped when the hook kept another one in the same second; when the log shows
    // many `unknown` gaps next to labelled blocks, keep the histogram's samples per callback instead.
    // shortcut: CPU time is the whole process's, and a block outside any callback that waited on a synchronous call
    // spends little of it, so such a block is dropped; when the owner sees stalls the log does not have, compare the
    // main thread's own CPU time instead.
    const unseen = seen.length === 0 && longest > threshold && longest <= MAX_UNSEEN_BLOCK_MS && cpuSpent >= longest * UNSEEN_BLOCK_CPU_SHARE
    if (unseen) seen.push({ at: wallNow() - longest, label: UNKNOWN_TASK, ms: Math.round(longest) })
```

- Что делает: считает CPU-время процесса за tick и пропускает задержку гистограммы, если на неё ушло меньше половины её
  длины в CPU или она длиннее 10 s.
- Почему здесь: вердикт ревью раунда 1: дочерний процесс, остановленный SIGSTOP на 700 ms, записал `709 unknown`. Так
  же ведут себя сон, пробуждение Windows, App Nap и пауза отладчика, а критерий Epic-а — «0 блоков > 200 ms за неделю».
  Проверено до правки: при SIGSTOP 700 ms гистограмма показала 709 ms, а CPU — 1,2 ms.
- Без него: каждый сон Mac или скрытое окно под App Nap добавляли бы блоки `unknown` в счёт Settings → Diagnostics.
- Требование: [Готово, когда, пункт 1](../issues/03-watchdog-main-thread-и-settings-diagnostics.md#готово-когда)
- Риски и пробелы test-ов: test-ы на test-часах: 709 ms при 5 ms CPU — не пишется; 800 ms при 399 ms — не пишется, при
  400 ms — пишется; 10 001 ms — не пишется, 10 000 ms — пишется. Настоящие сон, App Nap и пробуждение Windows не
  воспроизведены. `powerMonitor` не используется: модуль не импортирует Electron.

## 8. Что сознательно не меняли

Остальные таймеры main не помечены: их блоки — `unknown`, как разрешает тикет. Код `LinkLogFile` не обобщали: ротация
log-а блоков повторяет её в `watchdog.ts`, потому что `src/main/link/log-file.ts` нет в «Где в коде». Budget test
Ticket-а 01 здесь не нужен (Ticket, пункт 7).

## 9. Как проверено

Сначала красные: test метки IPC и test таймера с `labelled(...)` писали `unknown`. Восемь mutant-ов первого раунда
меняли условия целиком и были красными, но mutant-ы границ (порог 180, `<=` → `<`, `>` → `>=`, `maxBytes ?? 1024`)
оставались зелёными — это нашло ревью. Раунд 1: test-ы 200 против 201 ms на обоих путях, ровно 1 MiB, новый log с нуля
байт, чтение `.1`–`.3`, обе границы окна 14 дней, задержка без CPU и длиннее 10 s. Test-ы на CPU, 10 s и счёт с нуля
были красными до правки. Десять mutant-ов раунда 1 — все красные. `pnpm lint`, `pnpm typecheck` — exit 0; test-ы
тронутых модулей (17 файлов) — exit 0; gate fast — exit 0, `[gate] green (fast)`.

## Проверить себя

1. Задача делает `await fs.promises.readFile(...)`, потом `JSON.parse` на 300 ms. С какой меткой это попадёт в log и
   почему не `unknown`?
   - Ответ: с меткой задачи: продолжение после `await` — свой callback promise-а, и в его `before` store уже метка
     задачи.
   - Строки: `src/main/perf/watchdog.ts:276-279`
2. Таймер обёрнут `labelled('timer:x', fn)`, `fn` держит поток 250 ms. Почему в log одна строка `timer:x`, а не ещё и
   `unknown` от callback-а таймера?
   - Ответ: рамка синхронной части записала блок и прибавила 250 ms к `nested` рамки таймера; собственное время рамки
     таймера ≈ 0, и она ничего не пишет.
   - Строки: `src/main/perf/watchdog.ts:262-266`
3. В одну секунду hook записал блок 220 ms, а гистограмма видела 900 ms. Что будет в log?
   - Ответ: только блок 220 ms: при сохранённом блоке задержка гистограммы считается им (`shortcut:`).
   - Строки: `src/main/perf/watchdog.ts:281-295`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Review round 2 (narrow), depth high. Head 4957c7617; delta from 19691393f.
>
> Holds:
> - All three round-1 Act on findings are fixed and tested.
> - Against the old `watchdog.ts`, three new tests go red: a delay with no CPU (test:167), a delay over 10 s (test:184) and the size of a new log (test:267).
> - The boundary tests are green on the old code, which was correct already, and red on mutants: 200/201 ms on the hook and on the histogram path, and the 1 MiB rotation edge.
> - The reviewer's own mutants of the CPU-share rule and the 10 s cap were all red: 9 mutants on the two tests.
> - SIGSTOP repeated under Electron's Node: 703 ms delay with 1.1 ms CPU, which is not logged now.
> - The per-await cost now reads the same in «Итог», the en and ru pages and the story: 0.22–0.25 µs with the hook against 0.015 µs without it. They also say how it was measured.
> - The delta touches only the round-1 findings and their low suggestions.
>
> Consider (low, not blocking; carried to the next ticket that touches the page):
> - `docs/features/storage-and-diagnostics.md:403` (ru :389) says the rule stops all suspend causes from counting. «Итог» says something weaker: worker CPU during App Nap may still log one false block. Mac sleep does not delay the timer at all, because the monotonic clock stops. Reword the page and drop Mac sleep from the list. Story §7 needs the same fix.
> - The CPU rule drops a real block that runs outside any callback and spends little CPU, for example a native window event that waits on `execFileSync`. This trade-off is stated in a `shortcut:` comment (watchdog.ts:289-291), on the page and in «Итог».
>
> Checks at 4957c7617: the three unit test files EXIT=0 (53/53); pnpm typecheck EXIT=0; pnpm lint EXIT=0; story-check EXIT=0; evidence-check --changed EXIT=0.
>
> Review depth: high — stated in the ticket
> Review tokens: 80225

Code: `docs/features/storage-and-diagnostics.md:403-403` · key lines: 403

```md
  and 1.2 ms of CPU), so none of them adds to the count. The price: a block outside any callback that waited on a
```
