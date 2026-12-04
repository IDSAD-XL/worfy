# Code story — worfy-project-panel 10: Возврат из Code story и Run туда, откуда их открыли

Kind: pr · Epic: worfy-project-panel · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Esc в Code story и в Run history всегда вёл на Canvas. Когда окно открывается на разговоре Orchestrator-а, Code story и
Run чаще открываются оттуда, и Esc уводил с разговора на Canvas.

- Требование: [Что происходит](../issues/10-возврат-из-code-story-и-run.md#что-происходит)

## 2. Место возврата запоминается при открытии

Code: `src/renderer/session/navigation.ts:64-86` · key lines: 72, 73, 74, 83, 84

```ts
const returnTo = new Map<ReturnableView, ShellView>()

/**
 * Shows `view` and remembers where its Esc leads: back to the view shown now when a view opened it, to the Canvas — as
 * before ticket 10 — when the palette or a toast did. Opened again from inside itself (Work track's "Open Run"), it
 * keeps the place it was first opened from.
 */
export function openReturnable(view: ReturnableView, from: OpenedFrom = 'view'): void {
  const shown = useNavigation.getState().view
  if (from === 'outside') returnTo.set(view, 'canvas')
  else if (shown !== view) returnTo.set(view, shown)
  setView(view)
}

/**
 * Esc out of `view`: back where it was opened from, the Canvas when nothing is remembered. The place is used up, so a
 * story and Run history opened from each other never send Esc back and forth.
 */
export function leaveReturnable(view: ReturnableView): void {
  const back = returnTo.get(view) ?? 'canvas'
  returnTo.delete(view)
  setView(back)
}
```

- Что делает: `openReturnable` запоминает вид, который был на экране, и показывает Code story (`story`) или вид Runs
  (`history`); `leaveReturnable` возвращает в запомненный вид и забывает его. Открытое из палитры или toast-а
  (`'outside'`) возвращается на Canvas. Повторное открытие изнутри того же вида место не меняет.
- Почему здесь: Ticket называет `src/renderer/session/navigation.ts` — там живёт вид окна. Session, которую показывает
  Session view, хранится там же (`opened`) и при открытии Code story не меняется, поэтому возврат в `session` показывает
  ту же Session. Почему память вне zustand store — решено по ходу: её никто не рисует.
- Без него: Esc не знал бы, откуда открыли вид, и оставался бы только Canvas.
- Требование: [Что строить](../issues/10-возврат-из-code-story-и-run.md#что-строить)
- Риски и пробелы test-ов: место возврата не сбрасывается, если вид покинули не через Esc (кнопкой toolbar); следующее
  открытие из другого вида его перезаписывает, а открытие изнутри того же вида унаследует старое — не проверено test-ом.

## 3. Esc в Code story уходит в запомненный вид

Code: `src/renderer/stories/StoryView.tsx:790-801` · key lines: 797

```tsx
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target instanceof Element ? event.target : null
      if (layerOf(target) !== null || target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      if (openLayers().length > 0) return
      leaveReturnable('story')
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [active])
```

- Что делает: Esc, который не забрали диалог, меню или текстовое поле, ведёт туда, откуда открыли историю. Так же
  устроен Esc в `src/renderer/flight-recorder/RunHistoryView.tsx` для вида Runs.
- Почему здесь: Ticket называет `StoryView.tsx`; для Run он называет `RunsView.tsx`, но Esc вида Runs живёт в
  `RunHistoryView.tsx` — правка там.
- Без него: Esc вёл бы на Canvas, как до Ticket-а.
- Требование: [Что строить](../issues/10-возврат-из-code-story-и-run.md#что-строить)
- Риски и пробелы test-ов: e2e на настоящем окне не добавлен; test рисует StoryScreen и RunHistoryView в jsdom.

## 4. Палитра и toast-ы возвращают на Canvas, как раньше

Code: `src/renderer/palette/commands.ts:741-756` · key lines: 754

```ts
function storyCommands({ project, model }: CommandContext): PaletteCommand[] {
  if (!project || !model || model.error !== null) return []
  const projectId = project.id
  const commands: PaletteCommand[] = []
  for (const epic of model.epics) {
    const path = epicStoryPath(epic)
    if (path === null) continue
    commands.push({
      id: `code-story:${epic.epic}`,
      group: 'View',
      title: 'Open code story',
      detail: `Epic ${epic.epic}`,
      keys: [`code story ${epic.epic}`, `story ${epic.epic}`],
      run: () => openStoryFile(projectId, path, 'outside'),
    })
  }
```

- Что делает: команды палитры передают `'outside'`; так же — «Open Run history» палитры (`shell/views.tsx`), toast-ы
  историй (`stories/use-story-toasts.ts`) и toast остановленного Run-а: его подписку ставит новый
  `installRunStopToasts` (`flight-recorder/open.ts`) с `openRunFromToast` за «Open history», а `main.tsx` только зовёт
  его. Pull requests остаётся видом worfy: Esc из истории, открытой там, возвращает в Pull requests (так и в e2e
  `test/e2e/code-story.spec.ts`).
- Почему здесь: пункт 3 «Что строить» — открытые не из worfy возвращают туда же, куда сейчас. Этих файлов нет в «Где в
  коде»; без них пункт не выполнить, потому что по умолчанию вид запоминается.
- Без него: история из палитры, открытой поверх разговора, по Esc возвращалась бы в разговор, а не на Canvas.
- Требование: [Что строить](../issues/10-возврат-из-code-story-и-run.md#что-строить)
- Риски и пробелы test-ов: test проходит путь toast-а целиком — событие `autopilot.changed`, toast, «Open history», Esc;
  сам вызов `installRunStopToasts()` в `main.tsx` test-ом не проверен. E2e с Pull requests локально не запускались,
  их проверяет CI.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/view-return.test.ts` до кода — exit 1, 6 test-ов красные (возврат в
  Session, в Pull requests, из Run в разговор, повторное открытие, Run из истории, `openRunFromToast`); после —
  exit 0, 12 test-ов (файл затем переименован в `.tsx`).
- Unit-test-ы затронутых модулей, 53 файла — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты 6 из 6 красные: без ветки `'outside'`, запоминание и при открытии изнутри себя, место не расходуется, Esc
  снова на Canvas, палитра как вид, toast Run-а как вид.
- Второй раунд (замечания review): test палитры проходит и строку Ticket-а `code-story:demo-cart/04`, test toast-а
  Run-а идёт через `installRunStopToasts`. Мутанты 2 из 2 красные: строка Ticket-а без `'outside'`,
  `installRunStopToasts` с `openRunHistory`. E2e `code-story.spec.ts` ждёт Pull requests после Esc из истории,
  открытой там; `docs/features/workflow.md` говорит, куда ведёт Esc.

## Проверить себя

1. Почему Esc из Code story, открытой в разговоре Session, показывает ту же Session, хотя запоминается только вид?
   - Ответ: Session, которую показывает Session view, хранится отдельно (`opened` по Project-у), и открытие истории её не
     меняет; возврат лишь ставит вид `session`.
   - Строки: `src/renderer/session/navigation.ts:71-75`
2. Почему «Open Run» в Work track не ломает возврат из вида Runs?
   - Ответ: при открытии изнутри того же вида (`shown === view`) место возврата не перезаписывается.
   - Строки: `src/renderer/session/navigation.ts:73-74`
3. Что не даёт Esc ходить по кругу между Code story и Run history, открытыми друг из друга?
   - Ответ: `leaveReturnable` забывает место после ухода, и второй Esc из того же вида ведёт на Canvas.
   - Строки: `src/renderer/session/navigation.ts:82-86`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-project-panel 10 (Esc returns to where a Code story or Run history was opened), head 2a98d6e9d, two lenses (correctness; tests).
>
> 1. e2e: `seenThenEsc` (test/e2e/code-story.spec.ts:239-247) takes the view to come back to; :307 and :591 expect `pull-requests` after Esc from a Code story opened in Pull requests; the title at :249 is updated. The other Esc checks there follow an open from the Canvas.
> 2. The Ticket row of the Command palette is held: the mutant without `'outside'` (src/renderer/palette/commands.ts:770) fails «the Epic row and the Ticket row» (`expected 'session' to be 'canvas'`).
> 3. The stop toast is wired in src/renderer/flight-recorder/open.ts:31 (`installRunStopToasts`); the test raises it through a fake `autopilot.changed` and presses «Open history»; the mutant with `openRunHistory` goes red. main.tsx:131 calls it with no argument; no import cycle.
> 4. docs/features/workflow.md:198: Esc goes back to the view the history was opened from, the Canvas from the Command palette and toasts.
> Round-1 lows taken: the RunsView.tsx comment; `forgetReturnPlaces` in `afterEach`.
>
> Low (not blocking): src/renderer/flight-recorder/stop-toast.ts:34 comment still names `openRunHistory … handed in by main.tsx`.
>
> Ran: 16 + 12 unit test files of the touched modules exit 0 (280/280 in the tests lens); pnpm typecheck exit 0; check-feature-docs exit 0; 2 + 2 mutants exit 1, trees restored. Not run: e2e (by rule) — CI decides on code-story.spec.ts.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 259407

Code: `test/e2e/code-story.spec.ts:239-247` · key lines: 239

```ts
async function seenThenEsc(window: Page, kind: 'epic' | 'pr', back: 'canvas' | 'pull-requests' = 'canvas'): Promise<void> {
  const view = window.getByTestId('story-view')
  await expect(view).toBeVisible()
  await expect(view.getByTestId('story-screen')).toHaveAttribute('data-kind', kind === 'epic' ? 'start' : 'step')
  await expect(view.getByTestId('story-chapter')).toHaveCount(kind === 'epic' ? 9 : 0)
  await window.keyboard.press('Escape')
  await expect(view).toBeHidden()
  await expect(window.locator(`.w-shell__view[data-view="${back}"]`)).toBeVisible()
}
```

Code: `src/renderer/palette/commands.ts:770-770` · key lines: 770

```ts
      run: () => openStoryFile(projectId, path, 'outside'),
```

Code: `src/renderer/flight-recorder/open.ts:31-31` · key lines: 31

```ts
export function installRunStopToasts(now = Date.now()): () => void {
```

Code: `docs/features/workflow.md:198-198` · key lines: 198

```md
  goes back to the view it was opened from, and to the Canvas when the Command palette or a toast opened it. It opens from **Code story** on the Epic frame, beside its archived Sessions, and in the
```

Code: `src/renderer/flight-recorder/stop-toast.ts:34-34` · key lines: 34

```ts
/** Opens the Run history screen at a Run: openRunHistory of open.ts, handed in by main.tsx. */
```
