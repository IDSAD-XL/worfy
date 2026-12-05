# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

Строки медленных кадров первого PR (#2680) показали long animation frame-ы renderer-а на 130–330 ms с blocking 0 ms и без
script-а. blocking 0 ms говорит только, что ни одна задача потока renderer-а не шла 50 ms и дольше. Этот PR сначала
добавил замер CPU процессов вокруг медленного кадра. CI run 47567562966 на head PR ответил: в 53 медленных кадрах
renderer занят на 21–211 % одного ядра, процесс GPU — на 1–14 %. Значит, renderer работает короткими задачами (или
потоками compositor-а и растеризации), а не ждёт GPU. Причину кадров дольше 200 ms строки не называют: в 9 из 18 таких
кадров нет `sessions.changed`, а во всех красных попытках есть такой кадр в конце turn-а Session (`tool_result`,
`subagent`, `result`, renderer на 146–211 %) — это главный открытый кандидат, и этот PR его не трогает. Зато строки
показали лишнюю работу: main шлёт `sessions.changed` на каждое событие Session Node-а, каждый text delta тоже, почти всегда
с одной новой `version`, а renderer на каждый такой view рисовал заново всё, что следит за views Session Node-ов. PR
убирает эти лишние перерисовки; test `frame-budget` после него, скорее всего, останется красным.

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
- Риски и пробелы test-ов: кадры дольше 200 ms это не убирает (в 9 из 18 нет `sessions.changed`). Гонку со старым view
  держат два test-а: после view без изменений и после изменившегося v3 более старый v2 отбрасывается; мутант без записи
  `versions` на изменившемся view красный. Сравнение `same` рассчитано на простые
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

## 4. Main замеряет CPU процессов раз в 100 ms

Code: `test/e2e/frame-budget.ts:266-272` · key lines: 272

```ts
/**
 * How often main samples the CPU of the processes while the streaming run is measured; the two samples around a slow
 * frame are at most two intervals longer than the frame. Most slow frames are 100–200 ms long, so a longer interval
 * would blur the share of each process two or three times; at 100 ms (run 47567562966) three of four attempts stayed
 * within the spread of main's runs without the sampling.
 */
export const CPU_SAMPLE_MS = 100
```

- Что делает: `watchCpuInMain` в main берёт `app.getAppMetrics()` с таким шагом и запоминает накопленное время CPU
  каждого процесса; `cpuIn` печатает в строке медленного кадра долю ядра у main, renderer-а и GPU между замерами вокруг
  кадра; `gpuStatusLine` — одну строку `app.getGPUFeatureStatus()`.
- Почему здесь: Ticket называет `test/e2e/frame-budget.ts`. 100 ms, а не 250 ms второго раунда: 35 из 53 медленных
  кадров длятся 100–200 ms, и при 250 ms доля каждого процесса размывается в 2–3 раза (замечание review раунда 2).
- Без него: следующий run не скажет, чем занят renderer в кадрах конца turn-а.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: цену замера на runner-е никто не мерил; три попытки из четырёх при 100 ms лежали в разбросе
  `main`. Настоящий `getAppMetrics` проверяет только e2e на macOS; локально e2e не запускался (запрет brief-а).

## 5. Доля CPU каждого вида процесса вокруг кадра

Code: `test/e2e/frame-budget.ts:283-297` · key lines: 284,285,291,293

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

- `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx` — до правки 2 из 3 красные, после — exit 0; теперь 4 test-а.
- 17 test-файлов модулей (все, что импортируют `src/renderer/session/node-sessions.ts`, плюс
  `test/unit/frame-budget.test.ts` и `test/unit/session-nodes.test.tsx`) — exit 0, 614 test-ов.
- Мутанты убиты: версия не двигается на view без изменений; версия не пишется на изменившемся view; вложенный объект всегда равен; нет суммы процессов одного
  вида.
- `pnpm typecheck`, `pnpm lint` — exit 0; gate fast в раунде 2 и 3 не запускался (CI гоняет весь набор).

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
   Lines: `test/e2e/frame-budget.ts:283-297`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 4 of worfy-polish/214 on head 7875d2417bf0ca49467580d1d3944dbc7bd3a743. The orchestrator checked it against the round-3 finding. The diff from d42697124 changes one file: the ticket text. No code changed.
> - Item 2 now has a `test-run fail` evidence line («frame-budget stays red: end-of-turn frames untouched by this PR»). `ticket evidence worfy-polish 214` prints `2. failed`.
> - «Итог»: the 1249.5 ms frame is now described as the ordinary flow of `sessions.changed` (×23 in that frame) plus the main `ledger.read` block.
> - The code verified in round 3 is unchanged.
>
> After the merge ticket 214 goes back to blocked. Still open: the frames over 200 ms at the end of a Session turn. A separate ticket will make main stop sending a view in which only `version` changed.
>
> Review depth: medium — ticket header (narrow 4th round by the orchestrator)
> Review tokens: not measured
