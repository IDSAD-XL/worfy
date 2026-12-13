# 10 — Browser, чья страница живёт в этом окне, не рисует в теле кадры

Type: task
Status: claimed 2026-12-13T12:41Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` Browser Node на Canvas показывает в теле одно из четырёх: выбор profile, «Asleep», кадры страницы
или OpenBar (`src/renderer/canvas/nodes/BrowserNode.tsx:582`–`:590`). Кадры (canvas `browser-frames`, `:376`) нужны,
только когда страницу рисует другое окно или другая Machine:
`const frames = life?.live === true && !life.here && choice.kind === 'use' && projectId !== undefined && readOnly === null`
(`:512`). Когда страница живёт в этом окне (`life.here`), её `<webview>` лежит поверх тела, и в теле — OpenBar (`:589`).

Выживший mutant S22-M3: `!life.here &&` удалено. Browser со страницей в этом окне получает в теле canvas кадров
(`:587`), его OpenBar (запрос открыть адрес) не показывается, а адресная строка ведёт через `navigateBrowserFrames`
(`:106`). Test-ы, где страница в этом окне (`test/unit/browser-node-life.test.tsx`, `life` по умолчанию `here: true`,
`:60`), смотрят на отметки рамки, а не на тело.

## Что делаем

Добавить test в `test/unit/browser-node-life.test.tsx`, блок «the marks on the frame of a Live Browser» (`:62`). Helper-ы
файла: `drawBrowser` (`:45`, profile выбран), `life` (`:60`), `main.lives`.

1. `main.lives = [life({ here: true })]`; `drawBrowser()`; дождаться Live (как соседние test-ы).
2. `screen.queryByTestId('browser-frames')` — null; тело (`browser-frame-body`) не содержит кадров.

С mutant-ом `browser-frames` на месте.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/browser-node-life.test.tsx`: с mutant-ом «`!life.here &&` удалено»
      (`src/renderer/canvas/nodes/BrowserNode.tsx:512`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/browser-node-life.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/canvas/nodes/BrowserNode.tsx`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/unit/browser-viewport.test.tsx` (там кадры
      страницы другого окна, `:133`) зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/browser-node-life.test.tsx` — критерий 1 (extend: блок «the marks on the frame of a Live Browser», `:62`)
- `test/unit/browser-viewport.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/canvas/nodes/BrowserNode.tsx` — адрес через кадры (`:106`), canvas кадров (`:376`), `frames` (`:512`), тело (`:582`–`:590`).
- `test/unit/browser-node-life.test.tsx` — `drawBrowser` (`:45`), `life` (`:60`), блок `:62`.
