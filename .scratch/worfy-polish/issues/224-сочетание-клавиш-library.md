# 224 — Сочетание клавиш для Library: ⇧⌘L, Ctrl+Shift+L на Windows

Type: task
Status: claimed 2026-12-06T12:17Z
Branch: worfy-polish/224
Blocked by: —
Source: владелец 2026-12-06, скриншот Results в Work panel: Library открывается только из «View all», строки Code stories
и Command palette.

Кто: агент. Глубина review — `low`.

## Что происходит

- Library (слой со всеми Results Project-а, `worfy-results` 06, ADR-0120 пункт 2) открывается из «View all» панели,
  строки Code stories и Command palette: запись «Library», `src/renderer/palette/commands.ts:418-432`
  (`openLibrary(project.id)`; `keys` там — слова поиска, не клавиши). Сочетания клавиш нет.
- Все сочетания — в реестре `SHORTCUTS`, `src/shared/shortcuts.ts:70-116`; меню берёт accelerator оттуда
  (`menuKeys`, `src/shared/shortcuts.ts:137-140`; `src/main/menu.ts:73`, `:112`, `:156`). Test реестра:
  `test/unit/shortcuts.test.tsx:54` (нет двух записей с одними клавишами в одном месте и записи места с клавишами
  `app`-записи), `:81` (что меню берёт на какой системе), `:293-330` (xterm.js и клавиши меню вне macOS).
- Подсказка клавиш в палитре — `detail: label(SHORTCUTS.shortcuts)` (`commands.ts:485`); в кнопке — `aria-keyshortcuts`
  (`src/renderer/shell/sidebar-visibility.ts:101`).

## Выбор клавиши

**⇧⌘L на macOS, Ctrl+Shift+L на Windows и Linux** (`primary('L', { shift: true })`). Довод:

- **⌘L / Ctrl+L не подходит.** На Windows и Linux это Ctrl+L — shell в Terminal Node чистит им экран. xterm.js
  отправляет его в shell как `^L` и отменяет событие (`@xterm/xterm/src/common/input/Keyboard.ts:308-310`: Ctrl с
  буквой без Shift), так что из терминала Library бы не открывалась, а запись пришлось бы помечать
  `shellKeeps`/`rendererCatchesOn`, как Ctrl+B и Ctrl+/.
- **Ctrl+Shift+L xterm.js не берёт**: ветка Ctrl+буква требует `!ev.shiftKey` (та же строка 308), других веток для
  Ctrl+Shift+буква нет (`Keyboard.ts:357-367`). Shell ничего не теряет, accelerator меню работает и в терминале.
- **Ни одна запись реестра и ни одна роль меню не занимает L.** Роли меню (`src/main/menu.ts:81-91`, `:143-160`:
  about, services, hide, hideOthers, unhide, quit, fileMenu, editMenu, reload, forceReload, toggleDevTools,
  togglefullscreen, windowMenu) держат ⌘H, ⌥⌘H, ⌘Q, ⌘W, ⌘Z, ⇧⌘Z, ⌘X, ⌘C, ⌘V, ⌘A, ⌥⇧⌘V, ⌘R, ⇧⌘R, ⌥⌘I, ⌃⌘F, ⌘M.
  Ближайшая запись с Shift — ⇧⌘M (`session.quote-comment`, `src/shared/shortcuts.ts:110`).
- На macOS ⇧⌘L — ещё и сочетание службы «Search With Google» (меню Services). Меню приложения стоит раньше служб, так
  что клавишу получает worfy; в «Итог» — проверка в Stable, что служба не перехватывает.

## Что строить

1. Запись `library` в `SHORTCUTS`: `{ id: 'library.open', title: 'Library', group: 'Window', scope: 'app', keys:
   primary('L', { shift: true }) }`.
2. Пункт меню View ▸ Library с `menuKeys(SHORTCUTS.library, platform)` (`src/main/menu.ts:146-158`); он шлёт команду
   окну, как Toggle Sidebar (`sendMenuCommand`, `src/shared/ipc/menu.ts`), окно открывает Library открытого Project-а.
   Без Project-а пункт неактивен (как запись палитры: она есть только с Project-ом, `commands.ts:420`).
3. Подсказка клавиш в записи палитры «Library»: `detail` с `label(SHORTCUTS.library)` (как `commands.ts:485`).
4. Строка в таблице сочетаний `docs/features/app-shell.md:525-545` (группа Window) и в окне Keyboard shortcuts — оно
   читает реестр само.
5. Library — чтение: на экране Read only клавиша работает.

## Где в коде

- `src/shared/shortcuts.ts:70-80` — запись реестра
- `src/main/menu.ts:146-158` — пункт View ▸ Library; `src/shared/ipc/menu.ts` — команда меню
- `src/renderer/palette/commands.ts:418-432` — подсказка клавиш у «Library»
- `src/renderer/results/library-store.ts:14` — `openLibrary`
- приём команды меню в окне — `followMenuCommand`, как `toggleSidebar` (`src/renderer/shell/sidebar-visibility.ts:78`)
- `test/unit/shortcuts.test.tsx`, `test/unit/menu-command.test.tsx`, `test/unit/palette-commands.test.tsx`
- `docs/features/app-shell.md:525-545` — таблица сочетаний (перевод в `docs/features/ru/` не считается, ADR-0088)

## Готово, когда

- [ ] Test реестра (`test/unit/shortcuts.test.tsx`) зелёный с новой записью: клавиши не совпадают ни с одной записью;
      accelerator — `CmdOrCtrl+Shift+L`.
- [ ] Test: команда меню Library открывает Library открытого Project-а; без Project-а пункт неактивен.
- [ ] Test палитры: у «Library» подсказка ⇧⌘L (Ctrl+Shift+L на Windows).
- [ ] `docs/features/app-shell.md` — строка Library в таблице сочетаний.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy нажми ⇧⌘L на Canvas, в разговоре и в Terminal Node → Должно быть: Library
      открывается везде, служба macOS не перехватывает.
  - needs: mac stable
