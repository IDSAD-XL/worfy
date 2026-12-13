# Code story — mutation-2026-12-13-r9 02: вид Code story не падает на → за последним экраном

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Вид Code story показывает story по одному экрану и листает экраны функцией `go`. Её граница не пускает номер экрана
за последний. Mutation testing нашёл выживший mutant: если ослабить границу до `next > screens.length`, → на
последнем экране ставит номер за конец, и вид падает при следующем render. Test листания доходил до последнего
экрана, но → и клик по правой половине там не пробовал, поэтому все test-ы оставались зелёными.

- Требование: [Что происходит](../issues/02-вид-code-story-не-падает-на-стрелке-за-последним-экраном.md#что-происходит)

## 2. Граница, которую держит новый test

Code: `src/renderer/stories/StoryView.tsx:599-603` · key lines: 600

```tsx
  const go = (next: number) => {
    if (next < 0 || next >= screens.length) return
    setIndex(next)
    setSeen((before) => new Set(before).add(next))
  }
```

- Что делает: строка 600 отказывает переходу на номер меньше нуля или не меньше числа экранов; иначе экран
  становится текущим и отмечается прочитанным. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет эту строку местом выжившего mutant-а M10.
- Без него: номер экрана выходит за конец, `screens[index]!` становится `undefined`, и вид Code story падает — человек
  теряет всю story на экране.
- Требование: [Что происходит](../issues/02-вид-code-story-не-падает-на-стрелке-за-последним-экраном.md#что-происходит)
- Риски и пробелы test-ов: кнопка «Next screen» на последнем экране неактивна и `go` не зовёт; её держит прежний test.

## 3. Клик по сцене идёт через ту же границу

Code: `src/renderer/stories/StoryView.tsx:663-670` · key lines: 669

```tsx
  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest(CLICK_OWNERS)) return
    const selection = globalThis.getSelection?.()
    if (selection !== null && selection !== undefined && !selection.isCollapsed) return
    const box = event.currentTarget.getBoundingClientRect()
    go(event.clientX - box.left < box.width / 2 ? index - 1 : index + 1)
  }
```

- Что делает: клик по правой половине сцены просит следующий экран, по левой — предыдущий, и оба идут через `go`.
- Почему здесь: Ticket называет клик по сцене (`:669`) среди путей к `go`.
- Без него: not recorded
- Требование: [Что делаем](../issues/02-вид-code-story-не-падает-на-стрелке-за-последним-экраном.md#что-делаем)
- Риски и пробелы test-ов: mutant «`go(...)` → `setIndex(...)`» на строке 669 до этого PR не ловил ни один test; новый
  test его ловит.

## 4. Новый test

Code: `test/unit/story-view.test.tsx:97-112` · key lines: 103, 108

```tsx
  it('stays on the last screen when → or the right half asks for one past it', () => {
    render(<StoryView story={prStory('pr-ru', 'ru')} codeOf={storyOwnCode} />)
    fireEvent.click(segments()[4]!)
    expect(screen.getByTestId('story-position').textContent).toContain('5 of 5')
    const heading = within(shownScreen()).getByRole('heading', { level: 2 }).textContent

    press('ArrowRight')
    expect(screen.getByTestId('story-position').textContent).toContain('5 of 5')
    expect(segments()[4]!.dataset.state).toBe('current')
    expect(within(shownScreen()).getByRole('heading', { level: 2 }).textContent).toBe(heading)

    clickStage(800)
    expect(screen.getByTestId('story-position').textContent).toContain('5 of 5')
    expect(segments()[4]!.dataset.state).toBe('current')
    expect(within(shownScreen()).getByRole('heading', { level: 2 }).textContent).toBe(heading)
  })
```

- Что делает: открывает story из пяти экранов, кликом по последнему сегменту переходит на «5 of 5», затем жмёт → и
  кликает по правой половине сцены; после каждого действия вид на месте: «5 of 5», последний сегмент текущий,
  заголовок экрана тот же.
- Почему здесь: Ticket просит test в блоке «the story of a PR…», рядом с test-ом листания, и действия через то, что
  видит человек: клавиши, клики, текст.
- Без него: mutant M10 и обход границы кликом по сцене проходят незамеченными.
- Требование: [Готово, когда, п. 1](../issues/02-вид-code-story-не-падает-на-стрелке-за-последним-экраном.md#готово-когда)
- Риски и пробелы test-ов: проверен только PR story; у Epic story та же функция `go`, отдельного test-а на последний
  экран Epic нет — Ticket его не просит.

## 5. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/story-view.test.tsx` — exit 0, 21 passed.
- Mutant M10 (`next >= screens.length` → `next > screens.length`): та же команда — exit 1, красный только новый test.
- Mutant «`go(...)` → `setIndex(...)`» в клике по сцене: та же команда — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test после → проверяет ещё и клик по правой половине, если оба идут через одну функцию `go`?
   Ответ: клик зовёт `go` отдельно от клавиши; если клик обойдёт `go`, граница его уже не держит, и это видно только
   через клик.
   Строки: `src/renderer/stories/StoryView.tsx:669`, `test/unit/story-view.test.tsx:108-111`
2. Что именно ломается у человека, если граница пропустит номер, равный числу экранов?
   Ответ: текущим становится экран за концом списка, его нет, и вид Code story падает при следующем render.
   Строки: `src/renderer/stories/StoryView.tsx:600-601`

## 6. Что нашёл review и что осталось

> VERIFIED: mutation-2026-12-13-r9/02 — the new test kills the ticket's mutant
>
> Review depth: low (batch review, lens correctness). Code story view: the new test in story-view.test.tsx:97-112 presses the right arrow and clicks the right half of the scene on the last screen and checks what a person sees (5 of 5, the last segment current, the same screen title). M10 at StoryView.tsx:600 (>= to >) is red on this test alone with the crash the ticket names; the click mutant at :669 and a key mutant at :655 (setIndex past go) are red too; 21 passed without them. No code or existing test changed.
>
> Checked: the ticket's mutant applied to the source makes the new test red (exit 1); without it the file is green twice in a row (exit 0); the diff under test/ only adds; no sleeps or timing bounds; paths via join; «Итог» line numbers and counts match.
