# 224 — Сочетание клавиш для Library: ⇧⌘L, Ctrl+Shift+L на Windows

Type: task
Status: done 2026-12-06T15:47Z
PR: #2739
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/shortcuts.test.tsx test/contract/view-menu.test.ts` exit 0 · mac - · 97f206041a2535a8bf47875ca21501370d5eb56d
  - evidence: review pass · PR #2739 · - - · eefcbf0f1c4ca13ba75800386cad07edd46a96f5
- [ ] Test: команда меню Library открывает Library открытого Project-а; без Project-а пункт неактивен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/shell.test.tsx test/contract/view-menu.test.ts` exit 0 · mac - · 97f206041a2535a8bf47875ca21501370d5eb56d
  - evidence: review pass · PR #2739 · - - · eefcbf0f1c4ca13ba75800386cad07edd46a96f5
- [ ] Test палитры: у «Library» подсказка ⇧⌘L (Ctrl+Shift+L на Windows).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-commands.test.tsx` exit 0 · mac - · 97f206041a2535a8bf47875ca21501370d5eb56d
  - evidence: review pass · PR #2739 · - - · eefcbf0f1c4ca13ba75800386cad07edd46a96f5
- [ ] `docs/features/app-shell.md` — строка Library в таблице сочетаний.
  - evidence: commit pass · worfy-polish/224: View ▸ Library with ⇧⌘L (Ctrl+Shift+L elsewhere) · - - · 97f206041a2535a8bf47875ca21501370d5eb56d
  - evidence: review pass · PR #2739 · - - · eefcbf0f1c4ca13ba75800386cad07edd46a96f5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47655259134/job/146116144451 · ci - · eefcbf0f1c4ca13ba75800386cad07edd46a96f5
- [x] (вручную) Сделай: в Stable worfy нажми ⇧⌘L на Canvas, в разговоре и в Terminal Node → Должно быть: Library
      открывается везде, служба macOS не перехватывает.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Итог

**Что сделано.** В реестре сочетаний — запись `library` (`src/shared/shortcuts.ts:82`): `primary('L', { shift: true })`,
место `app`, группа Window. Пункт View ▸ Library (`src/main/menu.ts:179`) несёт её accelerator `CmdOrCtrl+Shift+L` на
всех системах (без `registerAccelerator: false`: xterm.js пропускает Ctrl+Shift+L) и шлёт окну `menu.command` с новой
командой `library`. Окно открывает Library своего Project-а: hook `useLibraryMenu` (`src/renderer/results/library-store.ts:32`),
его зовёт `AppShell` (`src/renderer/shell/AppShell.tsx:118`). Строка палитры «Library» показывает клавишу в `detail`
(`src/renderer/palette/commands.ts:426`): ⇧⌘L, на Windows Ctrl+Shift+L. Окно Keyboard shortcuts и Settings → Shortcuts
показывают запись сами, из реестра.

**Решения, где тикет молчит:**
- «Без Project-а пункт неактивен»: main не знает Project окна, знает только страница. Новый канал `menu.library`
  (`src/shared/ipc/menu.ts:36`, `local`, boolean): страница говорит main, показывает ли она Project; main хранит ответ на
  окно рядом с `menu.ready` (`src/main/ipc/menu.ts:113`) и включает пункт, пока Project есть у окна в фокусе
  (`src/main/menu.ts:139`, пересчёт на `browser-window-focus` и на каждый ответ страницы). Новый документ страницы
  (Reload) сбрасывает ответ в «нет Project-а» (`src/main/ipc/menu.ts:64`), пока новая страница не скажет снова.
- Когда закрыто последнее окно на macOS, пункт остаётся в последнем состоянии (комментарий `shortcut:` у
  `syncLibraryItem`): клик тогда никому ничего не шлёт.
- Место в меню View — своей группой между Toggle Full Screen и Toggle Sidebar, с разделителями; Toggle Sidebar и
  Show Minimap остались последними.
- `detail` строки палитры был «Every Result of the Project, by day» — теперь клавиша, как у «Keyboard shortcuts».
- Read only: команда не смотрит на режим, Library открывается и на экране только для чтения (test палитры с `readOnly`).
- Test-ы окна — в `test/unit/shell.test.tsx` (там живут test-ы `AppShell` и команды меню Toggle Sidebar), test-ы меню — в
  `test/contract/view-menu.test.ts`; `test/unit/menu-command.test.tsx` из следа не понадобился.
- Страницы: `docs/features/app-shell.md` (таблица сочетаний, таблица меню, пункт Library, `menu.library` в «How it
  works»), `docs/features/sessions.md` (откуда открывается Library); перевод `docs/features/ru/app-shell.md` — таблицы
  и пункт Library, по брифу.

Проверки (commit 97f206041):
- красный test сначала: `node scripts/vitest-electron.mjs test/unit/shortcuts.test.tsx test/unit/palette-commands.test.tsx
  test/unit/shell.test.tsx test/contract/view-menu.test.ts` — exit 1, 39 failed (нет записи `library`, нет пункта меню,
  нет канала `menu.library`, нет команды `library`).
- после правки 36 test-файлов модулей (реестр, меню, палитра, shell, Library, Session view, focus mode) — exit 0, 1484
  passed, 5 skipped; 4 test-файла IPC (`ipc.test.ts`, `ipc-renderer.test.tsx`, `link-access.test.ts`,
  `pushed-channel.test.tsx`) — exit 0. `pnpm typecheck` — exit 0; `pnpm lint` (с evidence-check --changed) — exit 0.
  gate fast не запускался (бриф): весь набор — CI.
- 6 мутантов, каждый красный: нет сброса на новом документе; пункт включён без Project-а; нет пересчёта на смену фокуса;
  окно открывает Project, бывший при mount; Library открывается без Project-а; клавиша без Shift.
- Test, что клавиша работает в Terminal: настоящий xterm.js не отменяет Ctrl+Shift+L (и с русской раскладкой), а Ctrl+L
  отменяет; ни одна другая запись реестра не берёт ⇧⌘L / Ctrl+Shift+L ни на Canvas, ни в Terminal; команда меню
  открывает Library на Canvas, в Session view и с фокусом в поле терминала.
- Не проверено: настоящее меню Electron и служба macOS «Search With Google» (ручной пункт — владельцу); `pnpm test`
  целиком и `ci-ok` на head PR ждёт Orchestrator.
