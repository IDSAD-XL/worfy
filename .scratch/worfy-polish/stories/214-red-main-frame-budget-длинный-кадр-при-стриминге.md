# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

Строки медленных кадров первого PR (#2680) показали long animation frame-ы renderer-а на 130–330 ms с blocking 0 ms и без
script-а. blocking 0 ms говорит только, что ни одна задача потока renderer-а не шла 50 ms и дольше. Этот PR сначала
добавил замер CPU процессов вокруг медленного кадра. CI run 47567562966 на head PR ответил: в 53 медленных кадрах
renderer занят на 21–211 % одного ядра, процесс GPU — на 1–14 %. Значит, renderer работает короткими задачами (или
потоками compositor-а и растеризации), а не ждёт GPU. В длинных кадрах много `sessions.changed`: ×23 в кадре 1249.5 ms.
Main шлёт его на каждое событие Session Node-а, каждый text delta тоже, и почти всегда меняется только `version`. А
renderer на каждый такой view рисовал заново всё, что следит за views Session Node-ов.

- Требование: [Итог, второй раунд](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#второй-раунд-pr-2702-что-показала-запись-cpu-и-исправление)

## 2. View без изменений не меняет store

Code: `src/renderer/session/node-sessions.ts:36-43` · key lines: 39,41,42

```ts
export function acceptSessionNodeView(view: SessionNodeView): void {
  const { byNode, versions } = useViewsStore.getState()
  const known = versions[view.nodeId]
  if (known !== undefined && view.version <= known) return
  const current = byNode[view.nodeId]
  if (current !== undefined && sameButVersion(current, view)) useViewsStore.setState({ versions: { ...versions, [view.nodeId]: view.version } })
  else useViewsStore.setState({ byNode: { ...byNode, [view.nodeId]: view }, versions: { ...versions, [view.nodeId]: view.version } })
}
```

- Что делает: view, равный тому, что уже есть, во всём, кроме `version`, двигает только версию Node-а в `versions`.
  `byNode` и объект view остаются прежними, поэтому `useSessionNodeViews`, `useSessionNodeView` и
  `useSessionNodeViewOf` отдают то же значение, и zustand не рисует заново их компоненты. Изменившийся view берётся как
  раньше. Старый view отбрасывается по `versions`, а не по версии объекта в `byNode`: она может отстать.
- Почему здесь: Ticket называет `src/renderer/` на пути стриминга, Ticket card-ы и строки статуса. Это единственное место,
  где окно принимает views Session Node-ов: и события `sessions.changed`, и ответ `sessions.views`.
- Без него: на каждый text delta Session Ship ticket-а (примерно 25 в секунду) заново рисуются все видимые Ticket card-ы,
  источник Epic-ов Canvas-а (он считает строку агента у всех Ticket-ов Project-а), Session Node и Sessions в sidebar.
- Требование: [Что строить, пункт 2](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: что этого хватит, чтобы кадр не уходил за 200 ms, unit test не доказывает: в 25 из 53
  медленных кадров `sessions.changed` нет. Это скажет macOS run job-а `macos-e2e`. Сравнение `same` рассчитано на простые
  данные (строки, числа, null, вложенные объекты); поле, которое придёт как `undefined` в одном view и отсутствует в
  другом, считается изменением, и view берётся, как раньше.

## 3. Сравнение «всё, кроме версии»

Code: `src/renderer/session/node-sessions.ts:20-28` · key lines: 22,25,28

```ts
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

const sameButVersion = (a: SessionNodeView, b: SessionNodeView): boolean => same({ ...a, version: 0 }, { ...b, version: 0 })
```

- Что делает: сравнивает два view по всем полям, вложенные объекты (`restart`) — по их полям; `version` обнуляется в
  обеих копиях.
- Почему здесь: рядом с единственным местом, которое его вызывает. Все поля, а не список: поле, которое добавят в
  `SessionNodeView` потом, тоже будет сравниваться, и его изменение не потеряется.
- Без него: равенство по ссылке не работает — каждый view из IPC новый объект.
- Требование: [Что строить, пункт 2](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: мутант «вложенный объект всегда равен» убит test-ом с двумя разными `restart`.

## 4. Main замеряет CPU процессов, теперь раз в 250 ms

Code: `test/e2e/frame-budget.ts:266-271` · key lines: 271

```ts
/**
 * How often main samples the CPU of the processes while the streaming run is measured; the two samples around a slow
 * frame are at most two intervals longer than the frame. Every 100 ms at first (run 47567562966); 250 ms since, so the
 * sampling, which runs on main's thread, costs less while it still tells a busy renderer from a busy GPU process.
 */
export const CPU_SAMPLE_MS = 250
```

- Что делает: `watchCpuInMain` в main берёт `app.getAppMetrics()` с таким шагом и запоминает накопленное время CPU
  каждого процесса; `cpuIn` печатает в строке медленного кадра долю ядра у main, renderer-а и GPU между замерами вокруг
  кадра; `gpuStatusLine` — одну строку `app.getGPUFeatureStatus()`.
- Почему здесь: Ticket называет `test/e2e/frame-budget.ts`. Реже, чем в первом раунде, потому что цену замера на
  runner-е никто не мерил, а одна из четырёх попыток на head PR вышла хуже разброса `main`.
- Без него: следующий run не скажет, занят ли renderer после исправления.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: промежуток вокруг кадра до 500 ms длиннее самого кадра, доля размыта. Настоящий
  `getAppMetrics` проверяет только e2e на macOS; локально e2e не запускался (запрет brief-а).

## 5. Доля CPU каждого вида процесса вокруг кадра

Code: `test/e2e/frame-budget.ts:282-296` · key lines: 283,284,290,292

```ts
function cpuIn(frame: SlowFrame, samples: readonly CpuSample[]): string {
  const before = samples.filter((each) => each.at <= frame.startAt).at(-1)
  const after = samples.find((each) => each.at >= frame.endAt)
  if (before === undefined || after === undefined) return 'cpu: not sampled'
  const spanMs = after.at - before.at
  const used = new Map<string, number>()
  for (const end of after.processes) {
    const start = before.processes.find((each) => each.pid === end.pid && each.type === end.type)
    if (start === undefined) continue
    const name = PROCESS_NAMES[end.type] ?? end.type.toLowerCase()
    used.set(name, (used.get(name) ?? 0) + end.seconds - start.seconds)
  }
  const shares = [...used].map(([name, seconds]) => ({ name, percent: Math.round(((seconds * 1000) / spanMs) * 100) })).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name))
  return `cpu over the ${fixed(spanMs)} ms around it: ${shares.map((share) => `${share.name} ${share.percent} %`).join(', ')}`
}
```

- Что делает: последний замер не позже начала кадра и первый не раньше конца; для каждого процесса, который есть в
  обоих, секунды CPU суммируются по виду (`Browser` — main, `Tab` — renderer, `GPU` — gpu). Без замеров по обе стороны —
  `cpu: not sampled`.
- Почему здесь: рядом с `rendererIn` и `mainIn`, которые описывают тот же кадр. Процесс без замера до кадра не считается:
  его накопленное время — вся его жизнь.
- Без него: замеры не связаны с кадром.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: сумма нескольких процессов одного вида теперь проверена fixture с двумя процессами `Tab`
  (замечание review раунда 1).

## 6. Что сознательно не меняли

Main по-прежнему шлёт `sessions.changed` на каждое событие Session Node-а (`src/main/agent/node-sessions.ts`, `setView`):
файла нет в разделе «Где в коде» ticket-а. Блок main 236 ms `ledger.read` не тронут. Бюджет 200 ms (`FRAME_BUDGET`), судья
кадров и timeout-ы те же; записи в `test/perf/known/frames/` нет.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx` — до правки 2 из 3 красные, после — exit 0.
- 17 test-файлов модулей (все, что импортируют `src/renderer/session/node-sessions.ts`, плюс
  `test/unit/frame-budget.test.ts` и `test/unit/session-nodes.test.tsx`) — exit 0, 614 test-ов.
- Мутанты убиты: версия не двигается на view без изменений; вложенный объект всегда равен; нет суммы процессов одного
  вида.
- `pnpm typecheck`, `pnpm lint`, `gate fast` — exit 0.

## Проверить себя

1. Почему версия Node-а хранится в `versions`, а не берётся из view в `byNode`?
   Answer: на view без изменений объект в `byNode` не меняется и его версия отстаёт; гонку со старым ответом решает
   последняя принятая версия.
   Lines: `src/renderer/session/node-sessions.ts:36-43`
2. Почему сравнение идёт по всем полям, а не по списку нужных?
   Answer: поле, добавленное в `SessionNodeView` потом, тоже сравнивается, и его изменение не будет отброшено.
   Lines: `src/renderer/session/node-sessions.ts:20-28`
3. Что в строках CPU указало на renderer, а не на GPU?
   Answer: процесс renderer-а занят на 21–211 % ядра, процесс GPU — на 1–14 % в тех же кадрах.
   Lines: `test/e2e/frame-budget.ts:282-296`
