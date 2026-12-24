# Code story — worfy-polish 406: «Connect…» из Getting started работает и при скрытом Sidebar

Kind: pr · Epic: worfy-polish · Ticket: 406 · PR: - · Language: ru

## 1. Что было не так

«Connect…» в Getting started просит открыть Add project. Просьбу слушала только секция Projects, а при скрытом Sidebar её на странице нет: кнопка молча не делала ничего. Рядом стояла мелочь в Project settings: текст отказа прошлого Save оставался и после удачного, если окно держал открытым «Edit profile…».

- Требование: [Что происходит](../issues/406-connect-из-getting-started-при-скрытом-sidebar.md#что-происходит)

## 2. Просьбу слушают окна, а не секция

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:629-631` · key lines: 631

```tsx
  useFocusAfterWindow(open)
  const link = useMachines()
  useEffect(() => { return onAddProjectRequest(() => void addProject(link)) }, [link])
```

- Что делает: `ProjectWindows` подписывается на просьбу об Add project и запускает его с последним известным состоянием Linked machines.
- Почему здесь: папка названа в ticket-е, а образец в нём — «Link a machine…», которое 402 отдал shell-у. `ProjectWindows` shell рисует рядом с Sidebar, поэтому скрытый Sidebar его не убирает.
- Без него: «Connect…» и «Connect your own project» при скрытом Sidebar не открывают ничего.
- Требование: [Что делаем](../issues/406-connect-из-getting-started-при-скрытом-sidebar.md#что-делаем)
- Риски и пробелы test-ов: если окно Projects упало при отрисовке, просьбу никто не слышит до Reload; об этом говорит сообщение на его месте.

## 3. Один Add project для «+» и для «Connect…»

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:604-611` · key lines: 606, 609

```tsx
const addProject = async (link: LinkState | undefined): Promise<void> => {
  // The messages of its steps are in the section: it comes into the panel, from Getting started too.
  showSidebarSection('ProjectsSection')
  setMessage(undefined)
  closeAddProject()
  if ((link?.linked.length ?? 0) > 0) return setPicking({ kind: 'machine' })
  await chooseAccounts(null, link?.machine?.name ?? 'This Machine')
}
```

- Что делает: прежний код секции, вынесенный из неё без новых шагов. Выбирает в Sidebar секцию Projects, закрывает начатый Add project и спрашивает Machine, если есть Linked machine, иначе сразу папку.
- Почему здесь: функцию зовут и «+» секции, и `ProjectWindows`; остальные шаги Add project уже лежат рядом вне секции.
- Без него: у «+» и у «Connect…» было бы два разных начала одного действия.
- Требование: [Что делаем](../issues/406-connect-из-getting-started-при-скрытом-sidebar.md#что-делаем)
- Риски и пробелы test-ов: Sidebar остаётся скрытым, выбор секции виден после его возврата. Системный выбор папки в test-ах подменён.

## 4. Удачный Save убирает прошлый отказ

Code: `src/renderer/shell/ProjectSettings.tsx:276-283` · key lines: 282

```tsx
    if (!result.ok) {
      setSaving(false)
      setFailure(result.error)
      return
    }
    // Saved, whatever comes of the word list: what the fields say now is no edit any more, and an earlier refusal is over.
    setFailure(undefined)
    setLoadedFields(fieldsKey(templates, terminalShell, vendor, folders, inbox, masking))
```

- Что делает: когда main записал настройки, текст прошлой ошибки уходит. Отказ списка слов, который идёт следом, ставит свою причину.
- Почему здесь: Project settings названы в ticket-е; ошибка убирается после ответа, потому что ticket говорит об удачном Save.
- Без него: под закрытым «Edit profile…» стояла бы причина отказа, хотя всё записано.
- Требование: [Что происходит](../issues/406-connect-из-getting-started-при-скрытом-sidebar.md#что-происходит)
- Риски и пробелы test-ов: пока Save ждёт ответа, прежняя причина ещё на экране.

## 5. Что сознательно не меняли

Сообщение о добавленном Project при скрытом Sidebar по-прежнему ждёт его возврата: так решено в 402. Вид окон и кнопок не менялся.

- Требование: [Итог](../issues/406-connect-из-getting-started-при-скрытом-sidebar.md#итог)

## 6. Как проверено

Новые test-ы без исправления красные (6), с ним зелёные и с `--repeats 9` (exit 0). 140 соседних файлов test-ов — exit 0, `pnpm typecheck` и `pnpm lint` — exit 0. Девять mutant-ов, все красные. e2e и настоящее окно Electron локально не запускались.

- Требование: [Готово, когда](../issues/406-connect-из-getting-started-при-скрытом-sidebar.md#готово-когда)

## Проверить себя

### 1. Почему просьбу слушает `ProjectWindows`, а не секция Projects?
Ответ: секция живёт внутри Sidebar и исчезает вместе с ним, а `ProjectWindows` рисует shell.
Строки: `src/renderer/shell/sidebar/ProjectsSection.tsx:631`

### 2. Почему прошлая ошибка убирается после ответа main, а не при нажатии Save?
Ответ: до ответа неизвестно, удался ли Save. При новом отказе на её место встанет новая причина.
Строки: `src/renderer/shell/ProjectSettings.tsx:276-282`
