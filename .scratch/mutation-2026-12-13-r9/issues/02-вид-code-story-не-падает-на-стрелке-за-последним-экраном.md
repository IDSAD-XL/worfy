# 02 — вид Code story не падает на → за последним экраном

Type: task
Status: done 2026-12-13T08:58Z
PR: #3011
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M10

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` вид Code story (`src/renderer/stories/StoryView.tsx`, один экран на шаг story) листает экраны
функцией `go` (`:599`): `if (next < 0 || next >= screens.length) return` (`:600`). Её зовут клавиши → и ← (`:652`–`:655`),
клик по правой или левой половине сцены (`:669`) и клик по сегменту.

Выживший mutant: `next >= screens.length` → `next > screens.length`. Test-ы остаются зелёными: test листания
(`test/unit/story-view.test.tsx:67`) доходит до последнего экрана кликом по сегменту и проверяет только, что кнопка
«Next screen» неактивна, но → и клик по правой половине на последнем экране не пробует. С mutant-ом → на последнем
экране ставит номер экрана за конец, `screens[index]!` (`:622`, `:672`) становится `undefined`, и вид Code story падает
при следующем render: человек теряет всю story на экране.

## Что делаем

Добавить test в `test/unit/story-view.test.tsx`, блок «the story of a PR: one screen per step…» (`:66`), рядом с test-ом
на `:67`. Действия — через то, что видит человек:

1. `render(<StoryView story={prStory('pr-ru', 'ru')} codeOf={storyOwnCode} />)` (в pr-ru пять экранов), клик по последнему
   сегменту (`segments()[4]`) → «5 of 5».
2. `press('ArrowRight')` (`:56`) → render не бросает, `story-position` по-прежнему содержит «5 of 5», последний сегмент
   `data-state="current"`, заголовок экрана тот же.
3. `clickStage(800)` (`:59`, правая половина) → то же.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/story-view.test.tsx`: с mutant-ом «`next >= screens.length` → `next > screens.length`»
      (`src/renderer/stories/StoryView.tsx:600`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/story-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/stories/StoryView.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-view.test.tsx` exit 1 with the mutant next > screens.length at StoryView.tsx:600 (only the new test red, 20 of 21 green), exit 0 without it (21 of 21) · mac - · 098710248aa9cb747ebeb8af5cdc1dfc9ef50f79
  - evidence: review pass · PR #3011 · - - · 2c1b0af810058fa15271a86bd39c73585dcdc990
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-view.test.tsx` exit 0, 21 of 21; the diff only adds one test · mac - · 098710248aa9cb747ebeb8af5cdc1dfc9ef50f79
  - evidence: review pass · PR #3011 · - - · 2c1b0af810058fa15271a86bd39c73585dcdc990
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49083000732/job/150984108375 · ci - · 2c1b0af810058fa15271a86bd39c73585dcdc990

## Тесты

- `test/unit/story-view.test.tsx` — критерий 1 (extend: блок «the story of a PR…», `:66`; `press`, `:56`; `clickStage`, `:59`)

## Где в коде

- `src/renderer/stories/StoryView.tsx` — `go` (`:599`, граница на `:600`), `markOf(screens[index]!)` (`:622`), клавиши (`:652`), клик по сцене (`:669`), `screens[index]!` (`:672`).
- `test/unit/story-view.test.tsx` — `press` (`:56`), `clickStage` (`:59`), test листания (`:67`).

## Итог

- Новый test `stays on the last screen when → or the right half asks for one past it` в
  `test/unit/story-view.test.tsx:97-112`, в блоке «the story of a PR…», сразу после test-а листания: клик по последнему
  сегменту pr-ru («5 of 5»), затем → и клик по правой половине сцены (`clickStage(800)`); после каждого — «5 of 5»,
  последний сегмент `data-state="current"`, заголовок экрана тот же.
- Код верен и сейчас: правки в `src/renderer/stories/StoryView.tsx` нет. Существующие test-ы не тронуты; файл — 21 passed.
- Mutant M10 (`next >= screens.length` → `next > screens.length`, `StoryView.tsx:600`) — exit 1, красный только новый
  test. Второй mutant (клик по сцене зовёт `setIndex(...)` вместо `go(...)`, `StoryView.tsx:669`) — exit 1, тоже красный
  только новый test: до него клик по правой половине на последнем экране не держал ни один test. Без mutant-ов — exit 0.
- Code story: [stories/02-вид-code-story-не-падает-на-стрелке-за-последним-экраном.md](../stories/02-вид-code-story-не-падает-на-стрелке-за-последним-экраном.md).
