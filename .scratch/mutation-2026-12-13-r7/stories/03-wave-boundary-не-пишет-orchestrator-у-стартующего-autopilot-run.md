# Code story — mutation-2026-12-13-r7 03: Wave boundary не пишет Orchestrator-у, которого берёт стартующий Autopilot run

Kind: pr · Epic: mutation-2026-12-13-r7 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а H4 в `appWaveBoundary` (`src/main/ipc/update.ts:392`): без
`|| sharedAutopilot().running(project.id)` настройка «Install updates at a Wave boundary» пишет «finish this Wave,
start no new one» и Orchestrator-у, которого уже берёт стартующий Autopilot run: у такого run-а `running()` уже true,
а `isUnattended()` ещё false. Run тогда молча останавливается после первой Wave. Test-ы оставались зелёными: у
`appWaveBoundary` test-ов не было. Ticket — только test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/03-wave-boundary-не-пишет-orchestrator-у-стартующего-autopilot-run.md#что-происходит)

## 2. Mock-и: опции WaveBoundary, Orchestrator-ы и workflow

Code: `test/contract/update-wiring.test.ts:73-94` · key lines: 75, 78, 86, 87, 93

```ts
vi.mock('../../src/main/update/wave-boundary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/update/wave-boundary')>()
  class NotedWaveBoundary extends actual.WaveBoundary {
    constructor(options: WaveBoundaryOptions) {
      super(options)
      waves.options.push(options)
    }
  }
  return { ...actual, WaveBoundary: NotedWaveBoundary }
})

vi.mock('../../src/main/agent/app-orchestrators', () => ({
  sharedOrchestrators: () => ({
    liveSession: (projectId: string) => (waves.closed.has(projectId) ? null : { send: () => undefined }),
    isUnattended: (projectId: string) => waves.unattended.has(projectId),
  }),
}))

// Every Project's workflow has one Epic in work: a claimed Ticket of `epic-a`.
vi.mock('../../src/main/workflow/reader', () => ({
  readWorkflow: () => Promise.resolve({ model: { tickets: [{ epic: 'epic-a', state: 'work' }] } }),
}))
```

- Что делает: `NotedWaveBoundary` — настоящий `WaveBoundary`, который запоминает опции, собранные `appUpdate()`, как
  `NotedRestarts` делает это для `Restarts`. Orchestrator-ы по умолчанию открыты и attended; test закрывает или делает
  unattended Project через `waves.closed` и `waves.unattended`. Workflow каждого Project-а даёт один Ticket в работе,
  поэтому `epicInWork` находит `epic-a`.
- Почему здесь: Ticket называет этот файл и эти три mock-а (раздел «Что делаем»); `epicInWork` и `inWork` остаются
  настоящими (`importOriginal`).
- Без него: `projects()` из опций не достать — у `appWaveBoundary` нет своего export-а.
- Требование: [Что делаем](../issues/03-wave-boundary-не-пишет-orchestrator-у-стартующего-autopilot-run.md#что-делаем)
- Риски и пробелы test-ов: mock `readWorkflow` не читает `root`, поэтому test не проверяет, что `projects()` передаёт
  ему путь Project-а; `path` Project-ам не добавлялся, чтобы не трогать старый mock store.

## 3. Стартующий run не получает сообщения

Code: `test/contract/update-wiring.test.ts:177-188` · key lines: 178, 186, 187

```ts
    it('tells each open Orchestrator a person runs, with the Epic in work', async () => {
      expect(await waveBoundaryOptions().projects()).toEqual([
        { projectId: 'alpha', epic: 'epic-a' },
        { projectId: 'beta', epic: 'epic-a' },
      ])
    })

    it('leaves out the Orchestrator a starting Autopilot run holds, though the run has not made it unattended yet', async () => {
      // The run is accepted and waits for its Orchestrator: running() is true, isUnattended() still false.
      seen.runs.set('alpha', { status: 'waiting', waitingFor: 'orchestrator', stopping: false })
      expect(await told()).toEqual(['beta'])
    })
```

- Что делает: без run-ов `projects()` отдаёт оба Project-а с их Epic-ом; с run-ом `alpha`, который ждёт своего
  Orchestrator-а (Orchestrator при этом открыт и attended), — только `beta`.
- Почему здесь: Ticket, раздел «Что делаем»: test этой формы — «без run-ов оба Project-а, с run-ом alpha — только beta».
- Без него: mutant H4 выживает.
- Требование: [Готово, когда](../issues/03-wave-boundary-не-пишет-orchestrator-у-стартующего-autopilot-run.md#готово-когда)
- Риски и пробелы test-ов: `send` не проверен — test смотрит только список Project-ов, а не то, кому ушло сообщение.

## 4. Порядок блоков и ожидание загрузки модулей

Code: `test/contract/update-wiring.test.ts:162-175` · key lines: 162, 167, 168, 172

```ts
  describe('appUpdate() wires the wait for a Wave boundary', { shuffle: false }, () => {
    // The idle watch (src/main/ipc/update.ts:342) and projects() (:382) both import ../projects/store dynamically; a
    // projects() whose import starts while the watch's is still pending is handed the real store by vitest, not its
    // fake. So the block waits for the watch's load first, as the Restarts block does: run alone, it would else
    // read the real, empty store of the data folder of setup-contract.ts.
    beforeAll(async () => {
      await vi.waitFor(() => expect(restartsOptions().idle.recheck()).toBe(true))
    })

    afterEach(() => {
      seen.runs.clear()
      waves.closed.clear()
      waves.unattended.clear()
    })
```

- Что делает: блок стоит внутри внешнего `describe('appUpdate()', { shuffle: false })` (`:122`) вместе со старым блоком
  Restarts, поэтому при `--sequence.shuffle` он не может пойти первым и сделать первый в файле `appUpdate()`.
  `beforeAll` ждёт, пока idle watch загрузит свои модули, как это делает старый блок. `afterEach` чистит run-ы и
  состояние Orchestrator-ов.
- Почему здесь: Ticket требует, чтобы новый блок не менял того, что видят старые test-ы, и чистил `seen` после test-а.
  Внешний блок и ожидание — находки review раунда 1. Почему vitest отдаёт второму импорту настоящий модуль — не записано.
- Без него: без внешнего `{ shuffle: false }` seed 3 даёт exit 1, красный старый test `:126`. Без ожидания блок,
  запущенный один, даёт exit 1, красный `:177`: `projects()` читает настоящий пустой store.
- Требование: [Что делаем](../issues/03-wave-boundary-не-пишет-orchestrator-у-стартующего-autopilot-run.md#что-делаем)
- Риски и пробелы test-ов: третий test (`:190`) держит две другие проверки строки `:392` — `isUnattended` и
  `liveSession === null`. Перемешивание файлов (как в CI) этот блок не меняет: модули грузятся один раз на файл.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/contract/update-wiring.test.ts`: без mutant-а — exit 0, 6 из 6; с mutant-ом
H4 (убрано `|| sharedAutopilot().running(project.id)`) — exit 1, красный `:184`; без
`|| open.isUnattended(project.id)` — exit 1; без `open.liveSession(project.id) === null ||` — exit 1. С
`--sequence.shuffle --sequence.seed=1` … `6` — exit 0 каждый. Блок один (`-t "Wave boundary"`) — exit 0.
`test/contract/update-wave-boundary.test.ts` — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему проверки `isUnattended` мало, чтобы не писать Orchestrator-у Autopilot run-а?
   Ответ: run сначала ставит себя в `starting` и только потом делает Orchestrator unattended; в этом окне
   `running()` уже true, а `isUnattended()` ещё false, и test ставит именно это состояние.
   Строки: `test/contract/update-wiring.test.ts:184-188`
2. Зачем mock `WaveBoundary` сделан подклассом настоящего класса, а не простой заменой?
   Ответ: `appUpdate()` строит его настоящим конструктором, а test достаёт `projects()` из запомненных опций; остальное
   из модуля (`epicInWork`) остаётся настоящим через `importOriginal`.
   Строки: `test/contract/update-wiring.test.ts:73-82`
3. Зачем внешний `describe` с `{ shuffle: false }`, если у каждого внутреннего блока он уже есть?
   Ответ: `shuffle: false` внутреннего блока держит порядок его test-ов, но не порядок блоков. Старый первый test
   должен сделать первый в файле `appUpdate()`, пока модули idle watch-а ещё не загружены.
   Строки: `test/contract/update-wiring.test.ts:121-126`
