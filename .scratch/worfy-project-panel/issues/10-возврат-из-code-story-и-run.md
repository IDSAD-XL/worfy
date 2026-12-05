# 10: Возврат из Code story и Run туда, откуда их открыли

Type: task
Status: done 2026-12-04T19:28Z
PR: #2610
Branch: worfy-project-panel/10
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решено советником» («Старт» — «Code story и Run, открытые из
разговора или панели, по Esc возвращают туда, откуда их открыли»); «Решения по реализации» («Модули» → окно, возврат
из Code story и Run); история 5; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Code story открывается `src/renderer/stories/open.ts`, Run — `src/renderer/flight-recorder/open.ts`; вид окна —
  `src/renderer/session/navigation.ts`.
- Когда окно открывается на разговоре Orchestrator-а, Code story и Run чаще открываются оттуда, а не с Canvas.

## Что строить

1. Вид, из которого открыли Code story или Run (разговор Session, панель Project-а, Canvas, другой вид), запоминается
   при открытии.
2. Esc в Code story и в Run возвращает в этот вид, к той же Session и той же вкладке панели.
3. Открытые не из worfy (уведомление, Command palette) — возвращают туда же, куда сейчас.

## Где в коде

- `src/renderer/stories/open.ts`, `src/renderer/stories/StoryView.tsx`
- `src/renderer/flight-recorder/open.ts`, `src/renderer/flight-recorder/RunsView.tsx`
- `src/renderer/session/navigation.ts`
- `test/unit/view-return.test.ts` (новый)

## Готово, когда

- [ ] Test: Code story, открытая из разговора Session, по Esc возвращает в эту Session; открытая с Canvas — на Canvas.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-return.test.tsx` exit 0 · mac - · 86223cd06031284f85145101a5b990cffdacb1c8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-return.test.tsx` exit 0 · mac - · 64d56c9d14c0cc0a9365e07f1b1d578079c14981
  - evidence: review pass · PR #2610 · - - · 2a98d6e9d7f8a076efd379422a2b5bde4e798844
- [ ] Test: Run, открытый из разговора, по Esc возвращает в разговор.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-return.test.tsx` exit 0 · mac - · 86223cd06031284f85145101a5b990cffdacb1c8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-return.test.tsx` exit 0 · mac - · 64d56c9d14c0cc0a9365e07f1b1d578079c14981
  - evidence: review pass · PR #2610 · - - · 2a98d6e9d7f8a076efd379422a2b5bde4e798844
- [ ] Test: открытые из Command palette и уведомления ведут себя как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-return.test.tsx test/unit/palette-commands.test.tsx` exit 0 · mac - · 86223cd06031284f85145101a5b990cffdacb1c8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-return.test.tsx test/unit/palette-commands.test.tsx test/unit/flight-recorder-stop-toast.test.ts` exit 0 · mac - · 64d56c9d14c0cc0a9365e07f1b1d578079c14981
  - evidence: review pass · PR #2610 · - - · 2a98d6e9d7f8a076efd379422a2b5bde4e798844
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47398708024/job/145282504102 · ci - · 2a98d6e9d7f8a076efd379422a2b5bde4e798844

## Итог

`src/renderer/session/navigation.ts` — два новых входа: `openReturnable(view, from)` показывает Code story (`story`) или
вид Runs (`history`) и запоминает, куда из него ведёт Esc; `leaveReturnable(view)` уходит туда. Открыл вид worfy
(`from = 'view'`, по умолчанию) — Esc ведёт в вид, который был на экране: в разговор Session, на Canvas, в Pull requests и
так далее. Открыли Command palette или toast (`from = 'outside'`) — Esc ведёт на Canvas, как раньше. Session view при
этом не размонтируется (AppShell прячет виды, а не убирает), а `opened` его Project-а не трогается: возврат показывает ту
же Session и то же состояние её панели. `openStory`/`openStoryFile`/`openMadeStory` (`stories/open.ts`) и
`openRunHistory` (`flight-recorder/open.ts`) получили аргумент `from`; Esc в `StoryView.tsx` и `RunHistoryView.tsx`
зовёт `leaveReturnable`. Подсказка Story view — «← → · Esc Back» вместо «Esc Canvas». Кнопки «Back» нет.

Вне «Где в коде» правились:

- `src/renderer/flight-recorder/RunHistoryView.tsx`, а не `RunsView.tsx`: Esc вида Runs живёт там (он же работает и
  под Work track).
- `src/renderer/palette/commands.ts` (оба «Open code story»), `src/renderer/shell/views.tsx` (палитра «Open Run
  history»), `src/renderer/stories/use-story-toasts.ts` (toast истории Epic-а и истории, сделанной кнопкой),
  `src/renderer/main.tsx` (toast остановленного Run-а: подписку ставит новый `installRunStopToasts` из
  `flight-recorder/open.ts` с `openRunFromToast`, `main.tsx` только зовёт его): передают `'outside'`. Без этого пункт 3
  не выполнить: по умолчанию вид запоминается.
- `test/unit/palette-commands.test.tsx`: ожидаемые аргументы `openRunHistory` из палитры.
- `test/e2e/code-story.spec.ts`: история, открытая в Pull requests, по Esc возвращается в Pull requests (два места и
  название test-а). Локально не запускался, проверяет CI.
- `src/renderer/flight-recorder/RunsView.tsx`: только комментарий о том, куда ведёт Esc.
- `docs/features/code-stories.md`, `flight-recorder.md`, `work-track.md`, `workflow.md` (только английские страницы):
  куда ведёт Esc.
- Test назван `test/unit/view-return.test.tsx`, а не `.ts`: `.ts`-test-ы проверяются tsconfig-ом Node без DOM и JSX, а
  test рисует StoryScreen и RunHistoryView.

Решено по ходу, где Ticket молчит:

- **Кнопка Runs в toolbar** — вход из вида worfy: Esc возвращает в вид, где её нажали (раньше — на Canvas).
- **Вид открыт повторно изнутри себя** («Open Run» в Work track, новая история поверх истории) — место возврата
  остаётся первым, иначе Esc остался бы в том же виде.
- **Место возврата расходуется**: после Esc оно забыто. Code story и Run history, открытые друг из друга, не гоняют Esc
  по кругу; второй Esc ведёт на Canvas.
- **Другой Project в sidebar** по-прежнему уводит из Code story и Run history на Canvas.
- **Память — в модуле, не в zustand store**: её никто не рисует, а форму store-а проверяют другие test-ы.
- Вкладку панели Project-а (Ticket 03) держит сама панель; Session view остаётся смонтированным, так что вкладка
  сохраняется, пока панель не держит её в состоянии, которое сбрасывается при скрытии вида.
