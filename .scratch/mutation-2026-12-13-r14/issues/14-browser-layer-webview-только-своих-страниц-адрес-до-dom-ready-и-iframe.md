# 14 — Browser layer: `<webview>` только для страниц этого окна, адрес до `dom-ready` не теряется, iframe не пишет адрес Node

Type: task
Status: claimed 2026-12-13T12:57Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S27-M3, S27-M4 и S27-M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` Browser layer (`src/renderer/canvas/overlays/BrowserLayer.tsx`) кладёт поверх Canvas по
`<webview>` на каждую страницу Browser-а, которую рисует это окно.

- Какие страницы: только с partition и Live в этом окне:
  `placed.filter((each) => each.partition !== null && live.has(each.page.id))` (`:403`; `live` — `:382`).
- Адрес, присланный до первого `dom-ready` страницы, откладывается: `navigate: (url) => { if (ready) load(url) else waiting = url }`
  (`:188`–`:190`; `waiting` — `:146`), и загружается, когда страница готова (`onReady`, подписка `:181`).
- Переход внутри страницы пишет новый адрес в Node (`patchData`, `:249`), но не переход внутри iframe:
  `if (isMainFrame === false || url === kept.current) return` (`:245`).

Выжившие mutant-ы:

- S27-M3: `&& live.has(each.page.id)` удалено. Browser, чью страницу рисует другое окно (или не Live), получает здесь
  второй `<webview>`.
- S27-M4: `else waiting = url` удалено. Адрес, присланный до первого `dom-ready` (агент открывает адрес сразу после
  создания Browser-а), молча теряется.
- S27-M5: `isMainFrame === false ||` удалено. Переход внутри iframe пишет адрес iframe в адрес Node.

## Что делаем

Добавить test-ы в `test/unit/browser-layer.test.tsx`. Main подменён через `main` (`:31`; `away` — `:35`, `lives`), Canvas
рисует `drawCanvas` (`:96`), операции ловит `apply` в `LayoutOpsContext.Provider` (`canvasTree`, `:81`–`:84`).

1. S27-M3. Условия test-а «leaves the tile opaque and what focus mode covers inert while another window draws the page»
   (`:296`, `main.away = ['b0']`) → `document.querySelectorAll('webview')` пуст. С mutant-ом один.
2. S27-M4. Живой `b0` нарисован (как test-ы `:138`); у его `<webview>` подменить `loadURL = vi.fn(() => Promise.resolve())`;
   `navigateBrowserPage('b0', 'https://example.com/')` (`src/renderer/canvas/nodes/browser-frame.ts:205`) до `dom-ready`,
   затем `dispatchEvent(new Event('dom-ready'))` → `loadURL` вызван с `https://example.com/`. С mutant-ом — никогда.
3. S27-M5. На `<webview>` живого `b0` событие `did-navigate-in-page` с `{ url: 'https://widget.example/x', isMainFrame: false }`
   → у `apply` нет операции `patchData` с этим адресом. С mutant-ом есть.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/browser-layer.test.tsx`: каждый красный со своим mutant-ом и зелёный без него — S27-M3
      «удалено `&& live.has(each.page.id)`» (`src/renderer/canvas/overlays/BrowserLayer.tsx:403`), S27-M4 «удалено
      `else waiting = url`» (`:190`), S27-M5 «удалено `isMainFrame === false ||`» (`:245`). Исполнитель ставит каждый
      mutant отдельно в своём worktree, запускает test-ы (`node scripts/vitest-electron.mjs test/unit/browser-layer.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/canvas/overlays/BrowserLayer.tsx`) и записывает exit code с mutant-ом и
      без как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/unit/browser-viewport.test.tsx` зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/browser-layer.test.tsx` — критерии 1 и 2 (extend: рядом с test-ом `:296`; `main` `:31`, `drawCanvas` `:96`)
- `test/unit/browser-viewport.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/canvas/overlays/BrowserLayer.tsx` — `waiting` (`:146`), `dom-ready` (`:181`), `navigate` (`:188`–`:190`), переход в странице (`:245`, `patchData` `:249`), отбор страниц (`:403`).
- `src/renderer/canvas/nodes/browser-frame.ts` — `navigateBrowserPage` (`:205`).
- `test/unit/browser-layer.test.tsx` — `main` (`:31`, `away` `:35`), `canvasTree` (`:81`), `drawCanvas` (`:96`), test `:296`.
