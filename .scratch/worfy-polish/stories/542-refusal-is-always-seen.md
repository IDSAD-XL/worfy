# Code story — worfy-polish 542: Отказ всегда виден человеку

Kind: pr · Epic: worfy-polish · Ticket: 542 · PR: - · Language: ru

## 1. Что было не так

Main мог отказать, а окно об этом молчало. Ответ в «Check yourself» выглядел сохранённым, Stop зависал на «Stopping…», «Open in editor» и
перетаскивание ничего не делали, а Trash с ошибкой чтения назывался пустым.

- Требование: [Что получает человек](../issues/542-refusal-is-always-seen.md#что-получает-человек)

## 2. Ответ, который main не сохранил

Code: `src/renderer/stories/story-marks.ts:74-81` · key lines: 78, 79

```ts
function takeBack(entry: Kept, checks: readonly StorySelfCheck[], reason: string): void {
  if (checks.length === 0) return
  changed(entry, {
    ...entry.shown,
    checks: entry.shown.checks.filter((check) => !checks.includes(check)),
    refused: [...entry.shown.refused, ...checks.map(({ question, answer }) => ({ question, answer, reason }))],
  })
}
```

- Что делает: убирает ответ из показанных и кладёт его в `refused` вместе с причиной. Экран по этому списку снова показывает вопрос с текстом.
- Почему здесь: пункт 1 ticket-а называет `story-marks.ts`. Сюда идут оба отказа: на сам ответ и на `stories.marks`, пока ключ story неизвестен.
- Без него: отказ был виден только в console, а на экране стоял правильный ответ, будто свой ответ записан.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: отказ сохранить отметку о прочитанном экране по-прежнему идёт только в console. Отметка видна, пока окно не перезагружено.

## 3. Когда отвечать нельзя, а когда фокус возвращается

Code: `src/renderer/stories/SelfCheck.tsx:90-99` · key lines: 92, 96

```tsx
  const wasKept = useRef(kept !== null)
  useEffect(() => {
    if (wasKept.current && kept === null && document.activeElement === document.body) field.current?.focus()
    wasKept.current = kept !== null
  }, [kept])
  const answer = (text: string | null): void => {
    if (readOnly !== null) return
    setAnswered(true)
    onAnswer(text)
  }
```

- Что делает: когда ответ снят, фокус с исчезнувшего ответа идёт в поле, но только если он никуда не ушёл. При доступе только на чтение ни кнопка, ни Cmd+Enter ничего не отправляют.
- Почему здесь: пункт 1 ticket-а называет `SelfCheck.tsx` и просит неактивные кнопки при Read only.
- Без него: фокус оставался бы на странице, а на Linked machine с Read only ответ уходил бы только за отказом.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: test-ы в jsdom видят фокус и состояние кнопок. Вид с причиной проверен на снимках в обеих темах, не в окне приложения.

## 4. Stop, который не дошёл

Code: `src/renderer/stories/story-build.ts:227-237` · key lines: 234, 235

```ts
  const stop = useCallback((): void => {
    if (run.kind !== 'running' || run.stopping) return
    const press = Symbol('stop')
    pressed.current = press
    setRun({ ...run, stopping: true, stopRefused: undefined })
    void invoke('stories.stop', { storyId: run.storyId }).then((result) => {
      const stopRefused = stopRefusal(result, 'no build runs under this button any more')
      if (stopRefused === null || pressed.current !== press) return
      setRun((now) => (now.kind === 'running' ? { ...now, stopping: false, stopRefused } : now))
    })
  }, [run])
```

- Что делает: при отказе сборка снова показана с активной кнопкой Stop и причиной. Ответ, который пришёл на Stop прошлой сборки, пропускается.
- Почему здесь: пункт 4 ticket-а называет `story-build.ts`. Причину для полоски сборки и для вопроса о строке составляет одна функция `stopRefusal`.
- Без него: после потерянной связи полоска стояла на «Stopping…» до конца сборки, а нажать Stop ещё раз было нельзя.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: настоящая связь между машинами не обрывалась, отказ даёт замена `invoke`.

## 5. Отказ жеста на Canvas

Code: `src/renderer/canvas/Canvas.tsx:236-240` · key lines: 238

```tsx
      async apply(op: LayoutOpInput, group?: Group, options?: GestureOptions) {
        const refusal = await applyRecorded(projectId, op, channelNow(), group, options)
        if (refusal !== undefined && options?.said !== true) sayRefused(projectId, op, refusal)
        return refusal
      },
```

- Что делает: говорит отказ любого жеста в toast. Вызов с `said` говорит причину сам или меняет то, чего никто не ждёт.
- Почему здесь: пункт 5 ticket-а просит одно место и называет эту строку. Toast тот же, что ввёл ticket 536 для кнопок Session Node-а.
- Без него: Node молча возвращался на прежнее место, и жест выглядел потерянным.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: toast один на Project: следующий отказ заменяет прошлый. Правки мимо `apply` (undo, «Show») говорят отказ своими словами.

## 6. Открыть файл в редакторе

Code: `src/renderer/machines/open-project-file.ts:12-18` · key lines: 15, 17

```ts
export async function openProjectFile(projectId: string, path: string): Promise<void> {
  dismissToast(KEY)
  const result = await invoke('shell.openInEditor', { projectId, path })
  if (!result.ok) showToast({ kind: 'error', key: KEY, projectId, text: `Could not open the file: ${shownReason('shell.openInEditor', result.error)}`, testId: KEY })
  // A symlink that leads to anything but a document: main asked, and the user chose to see it in the file manager.
  else if (result.value.revealedIn !== undefined) showRevealed(result.value.revealedIn)
}
```

- Что делает: открывает файл Project-а, а отказ показывает в toast. Если вместо файла показана папка, об этом говорит прежний toast.
- Почему здесь: пункт 2 ticket-а просит одну общую функцию для Ticket и ADR.
- Без него: в обоих местах отказ отбрасывался, и щелчок не делал ничего.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: Evidence matrix, материалы Epic-а и Results оставлены со своими словами; ссылками в Markdown занят ticket 524.

## 7. Скрытый Node не вернулся

Code: `src/renderer/canvas/show-node.ts:34-39` · key lines: 36, 38

```ts
export async function showNodeSaid(projectId: string, node: Pick<LayoutNode, 'id' | 'hidden' | 'archived'> & { kind?: string }): Promise<boolean> {
  const refused = await showNode(projectId, node)
  if (refused === undefined) return true
  showToast({ kind: 'error', key: `show-refused:${projectId}`, projectId, text: `Could not show the ${node.kind === undefined ? 'Node' : kindLabel(node.kind)} on the Canvas: ${refused}`, testId: 'show-refused' })
  return false
}
```

- Что делает: возвращает Node на Canvas и отвечает, получилось ли. По этому ответу sidebar и Command palette решают, двигать ли камеру.
- Почему здесь: пункт 6 ticket-а называет оба места. История Session-ов пишет ту же причину под строкой, поэтому берёт `showNode` без toast-а.
- Без него: камера шла к Node-у, которого на Canvas нет, и щелчок ничего не объяснял.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: при Resume из истории Session открывается и после отказа, рядом стоит toast.

## 8. Trash, который не прочитан

Code: `src/renderer/canvas/overlays/TrashPopover.tsx:43-52` · key lines: 48, 50

```tsx
  const reload = useCallback(() => {
    if (projectId === undefined) return
    const read = (last.current += 1)
    void invoke('trash.list', { projectId }).then((result) => {
      // A later read answers for the list as it is now.
      if (read !== last.current) return
      if (result.ok) setState({ projectId, entries: result.value.entries })
      else setState((now) => ({ projectId, entries: now?.projectId === projectId ? now.entries : null, error: shownReason('trash.list', result.error) }))
    })
  }, [projectId])
```

- Что делает: хранит прочитанные строки отдельно от причины отказа. Ответ, который обогнало более новое чтение, отбрасывается.
- Почему здесь: пункт 7 ticket-а: чтение, которое идёт или не удалось, отличается от пустого списка.
- Без него: при ошибке чтения popover писал, что за три дня ничего не удалено.
- Требование: [Что делаем](../issues/542-refusal-is-always-seen.md#что-делаем)
- Риски и пробелы test-ов: после ошибки чтение само не повторяется: следующее приходит при открытии popover-а или с изменением Trash.

## 9. Что сознательно не меняли

- Закрытие Terminal завершает shell и тогда, когда Node убрать не удалось: так записано в коде.
- Адрес и профиль, которые браузер записывает сам, отказывают молча: этого никто не нажимал.
- Подозрения из отчёта, которых нет в ticket-е, не тронуты.

## 10. Как проверено

- Новые test-ы красные на коде `99930c061` и зелёные с исправлением; mutant-ы красные.
- Test-ы изменённых модулей, проверка типов, eslint по изменённым файлам и `check-feature-docs` — exit 0.
- Gate fast, e2e, окно приложения и Windows не запускались.

## Проверить себя

### 1. Почему ответ показывается сразу, а не после согласия main?
Ответ: так правильный ответ виден без ожидания, а отказ всё равно не теряется: ответ снимается, и вопрос возвращается с текстом и причиной.
Строки: `src/renderer/stories/story-marks.ts:78`

### 2. Зачем Stop помнит, какое нажатие было последним?
Ответ: отказ на Stop прошлой сборки может прийти, когда уже останавливают следующую. Без этого он вернул бы кнопку чужой сборке.
Строки: `src/renderer/stories/story-build.ts:234`

### 3. Почему Canvas не говорит отказ для вызовов с `said`?
Ответ: такой вызов говорит причину на своём месте, и человек увидел бы её дважды, либо изменения никто не ждал.
Строки: `src/renderer/canvas/Canvas.tsx:238`
