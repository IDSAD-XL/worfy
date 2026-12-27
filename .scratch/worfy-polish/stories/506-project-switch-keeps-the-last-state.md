# Code story — worfy-polish 506: Переключение Project-а показывает последнее известное состояние сразу и меняет экран один раз

Kind: pr · Epic: worfy-polish · Ticket: 506 · PR: - · Language: ru

## 1. Что было не так

Окно удаляло свои копии Project-а, как только уходил последний его экран. Каждое переключение начиналось с пустого: вместо беседы «Starting the Orchestrator…», потом пустая беседа, потом сообщения; Epics и In work появлялись по одному, Canvas ждал камеру от main. По замеру в CI повторный возврат к большому Project-у занимал на беседе от 0,7 до 1,2 с.

- Требование: [Что происходит](../issues/506-project-switch-keeps-the-last-state.md#что-происходит)

## 2. Копия остаётся, пока Project в списке

Code: `src/renderer/kept-copies.ts:66-76` · key lines: 73

```ts
  const leave = (key: string): void => {
    const visit = visits.get(key)
    if (visit === undefined) return
    visit.users -= 1
    if (visit.users > 0) return
    visits.delete(key)
    close(key)
    if (!isListed(projectOf(key)) || !keep(key)) return drop(key)
    if (one) dropWhere((other) => projectOf(other) === projectOf(key))
    kept.add(key)
  }
```

- Что делает: когда уходит последний экран, закрывает подписку в main, как раньше, а копию оставляет, если Project есть в списке окна и в ней что-то прочитано. `keep` помечает её `unconfirmed`.
- Почему здесь: ticket требует, чтобы копии workflow, Pipeline и Sessions оставались, а лишних watch-ей не было; brief — одно правило для всех store-ов вместо трёх копий.
- Без него: возврат снова начинался бы с пустого экрана.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: копии живут в памяти окна, их число ограничено только списком Project-ов; беседа хранится одна на Project, последняя показанная. `test/unit/kept-copies.test.tsx`, `test/unit/project-return.test.tsx`.

## 3. Delta до ответа не ложится на старую копию

Code: `src/renderer/workflow/useWorkflow.ts:82-90` · key lines: 85

```ts
function onChanged(delta: WorkflowDelta): void {
  if (copies.visit(delta.root) === undefined) return
  const entry = useWorkflowStore.getState().byRoot[delta.root]
  if (!entry?.model || entry.unconfirmed) {
    early.set(delta.root, [...(early.get(delta.root) ?? []), delta])
    return
  }
  setEntry(delta.root, { model: applyWorkflowDelta(entry.model, delta), error: undefined })
}
```

- Что делает: delta, которая пришла раньше ответа `workflow.open` этого визита, откладывается в `early`; ответ приходит, и она применяется к свежей модели.
- Почему здесь: ticket называет этот случай отдельно: delta не ложится на старую копию и не теряется.
- Без него: к старой модели прибавилась бы одна новая правка, а ответ затем мог бы её стереть.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: у Pipeline событие несёт весь снимок, поэтому там берётся более новый из двух. Оба порядка есть в `test/unit/kept-copies.test.tsx`.

## 4. Действия ждут свежего чтения

Code: `src/renderer/projects/confirmed.ts:12-14` · key lines: 13

```ts
export function useTicketsWait(root: string | undefined): string | null {
  return useWorkflow(root).unconfirmed === true ? TICKETS_WAIT : null
}
```

- Что делает: говорит, почему действие по Ticket-ам неактивно: на экране то, что осталось с прошлого визита. Место то же, где read-only экран называет свою причину.
- Почему здесь: ticket требует, чтобы действие, которое что-то запускает или пишет, не опиралось на неподтверждённую копию.
- Без него: человек мог бы запустить Wave по Ticket-ам, которые за это время закрыли, или разослать ответ по старому тексту.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: кнопки на долю секунды неактивны после каждого возврата. Не ждут жесты с местом Node-а на Canvas и Settings → Pipeline: их запись не берёт данных из старой копии или сверяется с версией. Запрос показать Ticket или Epic на Canvas не ждёт, а повторяется после чтения, если место изменилось (`src/renderer/canvas/follow-request.ts`). `test/unit/unconfirmed-copy.test.tsx`, `test/unit/canvas.test.tsx`.

## 5. Беседа до ответа main

Code: `src/renderer/session/SessionView.tsx:614-615` · key lines: 615

```tsx
  const saved = useLayout(projectId).state?.layout.nodes.find((node) => node.kind === ORCHESTRATOR_KIND)
  const nodeId = opened !== null ? opened.nodeId : (orchestrator.nodeId ?? (readOnly === null && orchestrator.refused === null ? (saved?.id ?? null) : null))
```

- Что делает: Node Orchestrator-а берёт из Layout, который окно хранит и так; панель беседы открывается, пока main ещё готовит Session. Отказ main показывается вместо неё.
- Почему здесь: ticket называет `useOrchestratorNode` причиной надписи «Starting the Orchestrator…» при каждом переключении.
- Без него: вся беседа с шапкой и правой панелью уступала бы место этой надписи.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: надпись остаётся в Project-е, где Orchestrator ещё не создан. Read-only окно идёт прежним путём.

## 6. Первое открытие: одна смена экрана, но с пределом

Code: `src/renderer/projects/switch-hold.ts:100-116` · key lines: 112

```ts
export function holdSwitch(before: string | null, next: ProjectView | undefined, change: () => void): boolean {
  if (next !== undefined && hold?.id === next.id && before !== null && isListed(before)) {
    hold.change = change
    return true
  }
  const waiters = dropHold()
  if (next === undefined || before === null || before === next.id || !isListed(before) || shown.has(next.id) || !preparing) {
    if (next !== undefined) shown.add(next.id)
    useComing.setState({ project: null })
    for (const waiter of waiters) waiter()
    return false
  }
  hold = { id: next.id, change, waiters, timer: setTimeout(endHold, HOLD_MS) }
  document.documentElement.dataset.openingProject = next.id
  useComing.setState({ project: next })
  return true
}
```

- Что делает: если у нового Project-а в окне ещё ничего нет, прежний остаётся на экране, пока `ProjectPreparer` читает части нового, но не дольше `HOLD_MS`.
- Почему здесь: ticket просит держать прежний Project до готовности частей и выбрать предел по замеру; Epics Project-а размером с репозиторий worfy пришли через 616 мс на Mac и 665 мс на Windows, предел 800 мс.
- Без него: экран менялся бы по частям, и каждая двигала бы соседние.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: если части не успели, экран меняется по пределу и дозагружается, как раньше. Окно Linked machine не удерживает ничего. `test/unit/switch-hold.test.tsx`.

## 7. Клики и клавиши во время ожидания

Code: `src/renderer/projects/switch-hold.ts:46-50` · key lines: 49

```ts
function refuseInput(event: Event): void {
  if (hold === null || isPick(event)) return
  event.preventDefault()
  event.stopImmediatePropagation()
}
```

- Что делает: пока прежний Project ещё виден, не пропускает ввод никуда, кроме мест выбора Project-а; там принимаются только указатель и клавиши списка, и дальше этого места клавиша не идёт.
- Почему здесь: ticket требует, чтобы ввод не ушёл ни в прежний, ни в новый Project по ошибке.
- Без него: клик по кнопке прежнего Project-а запустил бы работу там, откуда человек уже ушёл.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: ввод внутри страницы Browser Node-а идёт мимо окна и не задерживается; пункты меню Electron не проверены.

## 8. Предел поиска в transcript-е Orchestrator-а

Code: `src/main/agent/orchestrator-transcript.ts:111-117` · key lines: 114

```ts
  const from = window.cursor.offset - LOOK_BACK_BYTES
  // `reset`: the file was truncated or replaced since the window after this one; what was read
  // so far stays the answer.
  while (!found() && window.start > Math.max(0, from) && !window.reset) {
    window = await readLinesBefore(file, { windowBytes, before: { offset: window.start, fileId: window.cursor.fileId } })
    take(window.lines)
  }
```

- Что делает: ищет модель и последний status block не дальше последних 4 МБ файла.
- Почему здесь: не записано в ticket-е: предел попросил Orchestrator по замеру, старт Session-а ждёт этого чтения.
- Без него: при файле в сотни мегабайт без status block-а старт Orchestrator-а ждал бы чтения всего файла: 0,5–1,25 с.
- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)
- Риски и пробелы test-ов: старый block дальше предела не показывается; worfy строит свой сразу после старта. Test считает прочитанные байты, а не время: `test/unit/orchestrator-transcript.test.ts`.

## 9. Что сознательно не меняли

Нет снимка на диск и нет нескольких Canvas в памяти: так решено в ticket-е. Самый долгий кадр переключения — рисование Canvas большого Project-а; сохранённая копия его не убирает.

- Требование: [Что делаем](../issues/506-project-switch-keeps-the-last-state.md#что-делаем)

## 10. Как проверено

- Новые test-ы красные без изменения: проверки убрали по одной (96 мутантов), и для каждой нашёлся красный test. Не покрыт лишний кадр ожидания в `CanvasFind.tsx`.
- Повторное переключение на обеих платформах — один шаг экрана; на беседе большой Project виден через 159–538 мс в двух замерах (было 687–1218). Mac runner шумит: 159–322 мс в одном замере, 403–538 в другом.
- Кнопки под полем ввода сдвигались через 0,3–1,3 с после каждого возврата в беседу: Effort, Permissions и число Habits ждали ответа main. Теперь окно показывает последний ответ сразу (`useCapabilities.ts`, `HabitsChip.tsx`); test сравнивает подписи первого кадра с прежними. Ширину в пикселях он не видит, поэтому ноль поздних сдвигов подтвердит CI.
- Test-ы тронутых модулей: 296 файлов, exit 0; `pnpm typecheck` exit 0; eslint изменённых файлов exit 0.
- `test/e2e/project-switch.spec.ts` в CI меряет переключение и падает, если повторный возврат показывает placeholder или пустой список.

## Проверить себя

1. Что увидит человек, если свежее чтение workflow после возврата закончится ошибкой?
   - Ответ: причину ошибки, а не старую копию: ответ с ошибкой ставит `model: undefined`.
   - Строки: `src/renderer/workflow/useWorkflow.ts:111-114`
2. Почему delta, пришедшая сразу после возврата, не применяется к модели на экране?
   - Ответ: эта модель помечена `unconfirmed`; delta ждёт ответа `workflow.open` и ложится на свежую модель, иначе ответ мог бы её стереть или она легла бы на старое состояние.
   - Строки: `src/renderer/workflow/useWorkflow.ts:82-90`
3. Когда прежний Project остаётся на экране после клика, а когда нет?
   - Ответ: только при первом открытии нового в этом окне и не дольше `HOLD_MS`; уже показанный Project встаёт на экран сразу из сохранённой копии.
   - Строки: `src/renderer/projects/switch-hold.ts:100-116`
