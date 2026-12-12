# Code story — worfy-polish 224: Сочетание клавиш для Library: ⇧⌘L, Ctrl+Shift+L на Windows

Kind: pr · Epic: worfy-polish · Ticket: 224 · PR: - · Language: ru

## 1. Что было не так

Library — слой со всеми Results Project-а — открывалась только мышью: «View all» панели, строка Code stories и запись
«Library» в Command palette. Сочетания клавиш не было, а `keys` у записи палитры — слова поиска, не клавиши.

- Требование: [Что происходит](../issues/224-сочетание-клавиш-library.md#что-происходит)

## 2. Одна запись реестра с Shift

Code: `src/shared/shortcuts.ts:80-82` · key lines: 82

```ts
  // View ▸ Library (worfy-polish ticket 224). Shift keeps Ctrl+L to the shell of a Terminal Node, which clears the screen
  // with it; xterm.js lets Ctrl+Shift+L through, so the menu takes the key inside a terminal too.
  library: { id: 'library.open', title: 'Library', group: 'Window', scope: 'app', keys: primary('L', { shift: true }) },
```

- Что делает: заводит запись `library` места `app`: ⌘ (Ctrl вне macOS) + Shift + L. Из реестра её читают accelerator
  меню, подпись в палитре, окно Keyboard shortcuts и Settings → Shortcuts.
- Почему здесь: Ticket называет этот файл и саму запись; выбор клавиши и довод против Ctrl+L записаны в разделе
  «Выбор клавиши» тикета.
- Без него: у меню и палитры не было бы общего источника клавиши, и подпись могла бы разойтись с accelerator-ом.
- Требование: [Что строить](../issues/224-сочетание-клавиш-library.md#что-строить)
- Риски и пробелы test-ов: служба macOS «Search With Google» тоже держит ⇧⌘L; что меню приложения получает клавишу
  раньше службы, проверит только ручной пункт в Stable.

## 3. Пункт меню включён, только пока у окна в фокусе есть Project

Code: `src/main/menu.ts:138-152` · key lines: 141, 151

```ts
/** Whether View ▸ Library has a Library to open: the focused window shows a Project. */
function libraryEnabled(): boolean {
  const focused = BrowserWindow.getFocusedWindow()
  return focused !== null && !focused.isDestroyed() && showsProject(focused.webContents)
}

/**
 * Enables or disables View ▸ Library of the installed menu for the focused window.
 * shortcut: the item keeps its state after the last window closes on macOS (a click then sends nobody anything), redo
 * when the item must look disabled with no window.
 */
function syncLibraryItem(): void {
  const item = Menu.getApplicationMenu()?.getMenuItemById(LIBRARY_MENU_ITEM_ID)
  if (item !== null && item !== undefined) item.enabled = libraryEnabled()
}
```

- Что делает: решает, активен ли View ▸ Library, по окну в фокусе и по тому, что его страница сказала о своём Project-е;
  `syncLibraryItem` переписывает `enabled` у установленного меню. Его зовут смена фокуса (`browser-window-focus`) и
  каждый ответ страницы.
- Почему здесь: Ticket требует, чтобы без Project-а пункт был неактивен, и называет `src/main/menu.ts:146-158` местом
  пункта; main сам Project окна не знает, поэтому решение опирается на ответ страницы.
- Без него: пункт и ⇧⌘L были бы активны в окне без Project-а, где открывать нечего.
- Требование: [Что строить](../issues/224-сочетание-клавиш-library.md#что-строить)
- Риски и пробелы test-ов: после закрытия последнего окна на macOS пункт остаётся в последнем состоянии (комментарий
  `shortcut:`); настоящее меню Electron в test-ах заменено поддельным.

## 4. Страница говорит main, показывает ли она Project

Code: `src/main/ipc/menu.ts:113-118` · key lines: 116, 117

```ts
  defineHandler(menuLibrary, (shows, { event }) => {
    const target = clientOf(event)
    if (target === undefined || target.isDestroyed()) return
    stateOf(target).showsProject = shows
    for (const listener of projectListeners) listener()
  }),
```

- Что делает: принимает `menu.library` (boolean) и кладёт ответ в состояние окна рядом с командами, которых ждёт
  `menu.ready`; новый документ страницы (Reload) сбрасывает его в «нет Project-а» и тоже будит подписчиков.
- Почему здесь: не записано в тикете; канал лёг в домен `menu`, где main уже хранит состояние страницы каждого окна и
  сбрасывает его на новом документе.
- Без него: после Reload пункт остался бы активным по ответу старой страницы.
- Требование: [Что строить](../issues/224-сочетание-клавиш-library.md#что-строить)
- Риски и пробелы test-ов: окно на Linked machine отвечает тем же каналом о Project-е, который показывает, — отдельного
  test-а для такого окна нет.

## 5. Окно открывает Library того Project-а, который показывает сейчас

Code: `src/renderer/results/library-store.ts:32-49` · key lines: 35, 39, 42, 45

```ts
export function useLibraryMenu(projectId: string | undefined): void {
  const shown = useRef(projectId)
  useLayoutEffect(() => {
    shown.current = projectId
  })
  useEffect(() => {
    return followMenuCommand('library', () => {
      if (shown.current !== undefined) openLibrary(shown.current)
    })
  }, [])
  const hasProject = projectId !== undefined
  useEffect(() => {
    if (!hasPreloadBridge()) return
    void invoke('menu.library', hasProject).then((result) => {
      if (!result.ok) console.error(`menu.library: View ▸ Library stays as it was: ${result.error}`)
    })
  }, [hasProject])
}
```

- Что делает: одна подписка на команду `library` на всю жизнь shell-а; Project берётся в момент команды, а не при
  mount. Main узнаёт только смену «есть Project / нет», а не каждую смену Project-а.
- Почему здесь: Ticket называет `openLibrary` в этом файле и приём команды «как toggleSidebar»; hook зовёт `AppShell`,
  как подписку Toggle Sidebar.
- Без него: команда меню доходила бы до окна, но никто бы не открывал Library.
- Требование: [Что строить](../issues/224-сочетание-клавиш-library.md#что-строить)
- Риски и пробелы test-ов: Read only не проверяется в этом hook-е вовсе — Library только читает; test на это есть у
  строки палитры, у команды меню — нет.

## 6. Test: в Terminal клавиша доходит до меню

Code: `test/unit/shortcuts.test.tsx:349-355` · key lines: 350, 351, 353

```tsx
  it('lets Ctrl+Shift+L through, with a Russian layout too: View ▸ Library gets it from a focused Terminal, and the shell had no use for it', () => {
    expect(pressInXterm({ key: 'L', code: 'KeyL', keyCode: 76, ctrlKey: true, shiftKey: true })).toBe(false)
    expect(pressInXterm({ key: 'Д', code: 'KeyL', keyCode: 76, ctrlKey: true, shiftKey: true })).toBe(false)
    // Ctrl+L without Shift is the shell's (it clears the screen): xterm.js keeps it, which is why the key carries Shift.
    expect(pressInXterm({ key: 'l', code: 'KeyL', keyCode: 76, ctrlKey: true })).toBe(true)
    expect(menuKeys(SHORTCUTS.library, 'win32')).not.toHaveProperty('registerAccelerator')
  })
```

- Что делает: жмёт клавишу в настоящем xterm.js: Ctrl+Shift+L он не отменяет (значит, Electron отдаст её меню и в
  терминале), а Ctrl+L отменяет — shell оставляет его себе.
- Почему здесь: в этом файле уже живут test-ы xterm.js и клавиш меню вне macOS (Ctrl+B, Ctrl+/).
- Без него: смена клавиши на вариант, который xterm.js съедает, прошла бы незамеченной, и в Terminal на Windows
  Library бы не открывалась.
- Требование: [Выбор клавиши](../issues/224-сочетание-клавиш-library.md#выбор-клавиши)
- Риски и пробелы test-ов: правило Electron «меню получает только неотменённые нажатия» в test-е не проверяется, на нём
  стоит и Ctrl+B.

## 7. Что сознательно не меняли

`followMenuCommand`, доставка и удержание `menu.command` — без изменений: новая команда идёт тем же путём, что и
Toggle Sidebar. `test/unit/menu-command.test.tsx` из следа не тронут.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/shortcuts.test.tsx test/unit/palette-commands.test.tsx test/unit/shell.test.tsx test/contract/view-menu.test.ts`
  — до правки exit 1 (39 упавших), после — exit 0.
- 36 test-файлов затронутых модулей — exit 0 (1484 passed, 5 skipped); 4 test-файла IPC — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- 6 мутантов, все красные: нет сброса на новом документе; пункт включён без Project-а; нет пересчёта на смену фокуса;
  Project, бывший при mount; открытие без Project-а; клавиша без Shift.

## Проверить себя

1. Почему пункт меню включает main по ответу страницы, а не по своему списку Project-ов?
   - Ответ: Project окна знает только страница (окно на Linked machine показывает чужой Project); main хранит её ответ
     на окно и смотрит на окно в фокусе.
   - Строки: `src/main/menu.ts:139-142`
2. Что не даёт ⇧⌘L открыть Library Project-а, который окно показывало раньше?
   - Ответ: подписка одна на всю жизнь shell-а, а Project читается из `shown.current`, который обновляется на каждом
     render-е.
   - Строки: `src/renderer/results/library-store.ts:33-41`
3. Почему у клавиши есть Shift?
   - Ответ: Ctrl+L xterm.js отменяет и шлёт shell-у как очистку экрана, поэтому меню его в терминале не получило бы;
     Ctrl+Shift+L xterm.js пропускает.
   - Строки: `test/unit/shortcuts.test.tsx:350-353`

## 9. Что нашёл review и что осталось

> VERIFIED: NARROW round 2 — the View ▸ Library item is built disabled, without asking for the focused window at menu build
>
> Head eefcbf0f1, checked by the orchestrator. CI on 315b1b652 was red: six contract/unit tests mock electron without BrowserWindow.getFocusedWindow, and the menu template called it while the menu was built at startup (src/main/index.ts:204), so main's start failed in those tests.
>
> The delta is one line in src/main/menu.ts:180: the item starts with `enabled: false`. That is right for the real app too: installAppMenu runs once, before the first window (its only caller is src/main/index.ts:204), so no window has focus then; syncLibraryItem (menu.ts:150-151) enables it on the page's menu.library answer and on focus changes, as before. libraryEnabled stays for those syncs.
>
> Commands (implementer): the six failing files plus the module and IPC tests, 20 files, 467 passed, EXIT=0; pnpm typecheck EXIT=0; pnpm lint EXIT=0 (with evidence-check); story-check EXIT=0. CI on the new head proves the rest.
>
> Review depth: low — ticket header (narrow round 2, by the orchestrator)
> Review tokens: not measured

Code: `src/main/index.ts:204-204` · key lines: 204

```ts
      inStep('installAppMenu', () => installAppMenu())
```

Code: `src/main/menu.ts:180-180` · key lines: 180

```ts
        { id: LIBRARY_MENU_ITEM_ID, label: 'Library', ...menuKeys(SHORTCUTS.library, platform), enabled: false, click: (_item, window) => sendMenuCommand('library', window) },
```
