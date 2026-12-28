# Code story — worfy-polish 554: Свёрнутый sidebar оставляет узкий rail

Kind: pr · Epic: worfy-polish · Ticket: 554 · PR: - · Language: ru

## 1. Что было не так

⌘B убирал sidebar целиком. Вместе с панелью пропадали иконки разделов, и человек не видел, сколько Sessions работает и сколько pull
request-ов его ждёт.

- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)

## 2. Один сохранённый ответ, три состояния

Code: `src/renderer/shell/sidebar-visibility.ts:79-80` · key lines: 80

```ts
  const visible = asked ?? saved[mode]
  return { visible, state: visible ? 'visible' : mode === 'focus' ? 'hidden' : 'collapsed', toggle }
```

- Что делает: переводит сохранённое `false` в «свёрнут» в обычном виде и в «скрыт» в focus mode.
- Почему здесь: ticket называет этот файл и велит читать записанное «скрыт» как «свёрнут», без нового поля.
- Без него: понадобилось бы новое поле настройки и перевод старых файлов, либо focus mode тоже оставлял бы rail.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: перезапуск проверяет e2e `focus-sidebar.spec.ts`, он переписан, но здесь не запускался.

## 3. Разделы остаются смонтированными

Code: `src/renderer/shell/Sidebar.tsx:330-332` · key lines: 330

```tsx
        <div className="w-sidebar__sections" hidden={collapsed} onFocus={(event) => (panelFocus.current = event.target)}>
          {ordered.map(({ id, Component }) => (
            <div key={id} className="w-sidebar__section" data-section={id} role="tabpanel" id={panelId(id)} aria-labelledby={tabId(id)} hidden={id !== active}>
```

- Что делает: в свёрнутом виде прячет панель, а не убирает её: тот же элемент `nav` остаётся на странице.
- Почему здесь: файл назван в ticket-е. Числа на иконках ставят сами разделы, а ticket требует видеть их у каждого.
- Без него: при каждом ⌘B разделы читали бы всё заново, а числа и набранный текст пропадали бы.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: test проверяет, что раздел не монтируется заново; сколько стоят скрытые разделы, не измерялось.

## 4. Клик по иконке

Code: `src/renderer/shell/Sidebar.tsx:273-277` · key lines: 276

```tsx
  const onSelect = (id: string) => {
    const open = !collapsed && id === active
    showSidebarSection(id)
    if (collapsed || (open && !focusMode)) onToggle?.()
  }
```

- Что делает: в свёрнутом виде открывает sidebar на разделе, а клик по иконке уже открытого раздела сворачивает его.
- Почему здесь: поведение задаёт ticket. Исключение для focus mode решено здесь: там sidebar уходит вместе с rail-ом, и иконка скрыла бы сама себя.
- Без него: из свёрнутого вида раздел открывался бы только в два шага.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: проверено unit test-ами; настоящий клик в окне приложения не проверялся.

## 5. Стрелки не открывают

Code: `src/renderer/shell/Sidebar.tsx:266-268` · key lines: 266

```tsx
    if (collapsed) setWalkedTo(section.id)
    else showSidebarSection(section.id)
    rail.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
```

- Что делает: в свёрнутом виде стрелки двигают фокус и запоминают, где он; в открытом, как и раньше, сразу показывают раздел.
- Почему здесь: правило задаёт ticket, файл в нём назван.
- Без него: первое нажатие ↓ на rail-е открывало бы sidebar.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: проверено unit test-ами; screen reader не проверялся.

## 6. Фокус не теряется

Code: `src/renderer/shell/AppShell.tsx:89-95` · key lines: 92

```tsx
    // Only a focus that went away with its element is moved: one that is still on screen stays.
    const shell = this.props.shell.current
    if (focused == null || shell === null || !outOfSight(focused)) return
    if (this.props.sidebar === 'collapsed' && !focused.matches(SIDEBAR_TOGGLE_SELECTOR)) focusRailTab(shell)
    // A layout effect: focus mode has made the toolbar inert — or hidden, while a tile is
    // see-through — or taken that off, before this runs.
    else focusSidebarToggle(shell)
```

- Что делает: если элемент с фокусом ушёл с экрана, отдаёт фокус иконке открытого раздела, а фокус кнопки — такой же кнопке на новом месте.
- Почему здесь: ticket называет `SidebarFocusKeeper`. Скрытая панель остаётся на странице, поэтому проверяется видимость, а не только наличие элемента.
- Без него: фокус падал бы на страницу, и Tab начинал бы с начала окна.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: переходы из панели, меню switcher-а, края и с rail-а проверены в `shell.test.tsx`; в Chromium их проверяет e2e, он не запускался.

## 7. Раздел, который надо увидеть, открывает sidebar

Code: `src/renderer/shell/sidebar-visibility.ts:88-91` · key lines: 90

```ts
export function openSidebar(): void {
  const mode = sidebarMode()
  if (!(useAsked.getState()[mode] ?? knownAppSettings()?.sidebar.visible[mode] ?? false)) ask(mode, true)
}
```

- Что делает: открывает sidebar того вида, который на экране, если он не открыт, и сохраняет это, как клик по иконке.
- Почему здесь: нашёл review: страница Assistant-а обещает, что клик по уведомлению и «Meet Assistant» открывают раздел. Функция стоит рядом с остальными переключателями.
- Без него: раздел выбирался бы в свёрнутом sidebar, и человек ничего бы не увидел.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: случай до ответа main проверен unit test-ом; настоящее уведомление macOS не нажималось.

## 8. Место rail-а

Code: `src/renderer/shell/shell.css:40-43` · key lines: 42

```css
.w-sidebar[data-collapsed] {
  width: var(--sidebar-rail-width);
  margin-top: var(--toolbar-height);
}
```

- Что делает: ставит rail под toolbar, который в этом состоянии начинается от левого края окна.
- Почему здесь: ticket объясняет: traffic lights шире 48 px, поэтому над rail-ом им не хватает места.
- Без него: traffic lights лежали бы поверх первой иконки и края rail-а.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: вид проверен снимками в Chromium при 100 % и 150 %, не в окне приложения; vibrancy macOS на них не видна.

## 9. Кнопки View остаются на rail-е

Code: `src/renderer/shell/Toolbar.tsx:83-84` · key lines: 84

```tsx
      {/* The View buttons of the Header zone; with no rail on screen, the rail's after a line (ViewZone.tsx). */}
      <ViewZone zone="header" views={{ layout, view, project, onViewChange }} withRail={!sidebarVisible && !railVisible} />
```

- Что делает: добавляет кнопки rail-а в toolbar, только когда rail-а нет.
- Почему здесь: ticket называет этот файл и оставляет прежнее правило только для вида без rail-а.
- Без него: в свёрнутом виде те же кнопки стояли бы дважды.
- Требование: [Что делаем](../issues/554-свёрнутый-sidebar-оставляет-rail.md#что-делаем)
- Риски и пробелы test-ов: единственный вид без rail-а — focus mode, а там toolbar закрыт слоем, поэтому прежнее правило на экране почти не видно.

## 10. Что сознательно не меняли

- Авто-сворачивание узкого окна и показ панели поверх Canvas при наведении: ticket их исключает.
- Пункт меню «Toggle Sidebar» и поле настройки.

## 11. Как проверено

- 228 test-файлов: затронутые модули, все test-ы, которые читают stylesheet-ы, Guide и страницы документов; exit 0.
- types всех четырёх проектов, eslint всего репозитория, `check-feature-docs`, `check-cyrillic`, `check-personal`; exit 0.
- 14 mutant-ов, все красные.
- 16 снимков страницы в Chromium: Canvas и Session, macOS и Windows, 100 % и 150 %, обе темы.
- Не запускались gate fast, e2e, окно приложения и Windows.

## Проверить себя

### 1. Почему один и тот же сохранённый ответ оставляет rail на Canvas и убирает его в focus mode?
Ответ: ответов два, по одному на вид, и смысл `false` зависит от вида. Focus mode нужен для чистого экрана, поэтому там это «скрыт».
Строки: `src/renderer/shell/sidebar-visibility.ts:79-80`

### 2. Что сломалось бы, если в свёрнутом виде не рисовать панель вовсе?
Ответ: разделы сами ставят числа на свои иконки и хранят прочитанное. Без них числа пропали бы, а при открытии всё читалось бы заново.
Строки: `src/renderer/shell/Sidebar.tsx:330-332`

### 3. Почему клик по иконке открытого раздела ничего не сворачивает в focus mode?
Ответ: там sidebar уходит целиком. Иконка, по которой нажали, исчезла бы вместе с ним.
Строки: `src/renderer/shell/Sidebar.tsx:273-277`
