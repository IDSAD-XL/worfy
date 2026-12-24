# Code story — worfy-polish 402: Поздний ответ не меняет открытое окно Add project, а «Link a machine…» не теряет набранное

Kind: pr · Epic: worfy-polish · Ticket: 402 · PR: - · Language: ru

## 1. Что было не так

Ответ о папке, пришедший после закрытия Add project, менял папку у окна, открытого потом: введённые ответы и черновик записались бы в чужой репозиторий. «Link a machine…» пропадало вместе с Sidebar и набранным адресом. Рядом стояли четыре мелочи: лишний вопрос о сохранённых словах Masking, причина отказа, которой не видно без Sidebar, пропавшая строка о Session team reviewer-а и нетронутый черновик, который закрывался без вопроса.

- Требование: [Что происходит](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-происходит)

## 2. Закрытие берёт новый номер

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:528-532` · key lines: 529

```tsx
const closeAddProject = (): void => {
  turn += 1
  setPicking(undefined)
  setConnecting(undefined)
}
```

- Что делает: закрывает окно Add project и меняет номер шага. То же делают новый Add project и выбор Machine; каждый ответ сверяет номер, с которым его ждали.
- Почему здесь: файл назван в ticket-е, номер у каждого Add project — его же решение.
- Без него: ответ закрытого шага считался бы своим и открывал окно.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: номер один на всё окно worfy: два Add project сразу в нём открыть нельзя.

## 3. Поздний ответ о папке

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:550-559` · key lines: 551, 553, 554

```tsx
const inspect = async (machine: string | null, machineName: string, path: string, vendorAccounts: ChosenAccounts): Promise<void> => {
  const mine = turn
  const inspected = await invokeOn(machine, 'projects.connect.inspect', { path, ...(vendorAccounts === undefined ? {} : { vendorAccounts }) })
  if (inspected.ok && inspected.value.status === 'added') return added(mine, machine, inspected.value.state, inspected.value.project, inspected.value.notice)
  if (late(mine)) return
  if (!inspected.ok) return fail(inspected.error)
  const answer = inspected.value
  if (answer.status === 'rejected') return fail(answer.reason)
  if (answer.status === 'new') setConnecting({ turn: mine, machine, machineName, folder: answer.folder, harnessHome: answer.harnessHome, vendorAccounts })
}
```

- Что делает: добавленный Project попадает в список всегда, потому что main его уже записал. Остальное поздний ответ не делает: не открывает окно и не сообщает об отказе.
- Почему здесь: файл назван в ticket-е; `inspect` назван там же как место дефекта.
- Без него: Connect записал бы ответы одной папки в репозиторий другой.
- Требование: [Что происходит](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-происходит)
- Риски и пробелы test-ов: сам запрос к медленной Machine не отменяется, отбрасывается только ответ. Пока он идёт, на экране ничего нет, как и раньше.

## 4. Причина отказа, когда секции не видно

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:514-518` · key lines: 516, 517

```tsx
const fail = (error: string): void => {
  const text = readableReason(error)
  if (sectionShown()) setMessage({ kind: 'error', text })
  else showToast({ kind: 'error', key: TOAST_KEY, testId: 'projects-error-toast', text })
}
```

- Что делает: если секция Projects на экране, причина стоит над списком; если Sidebar скрыт или в нём другая секция — причину говорит toast.
- Почему здесь: файл назван в ticket-е. Секции остаются на странице скрытыми, поэтому видимость читается со страницы.
- Без него: окно закрывалось, а почему — было видно только после возврата Sidebar.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: прочие сообщения (Project добавлен) по-прежнему ждут Sidebar.

## 5. Focus после окна, которое рисует shell

Code: `src/renderer/shell/sidebar-visibility.ts:106-116` · key lines: 110, 111

```ts
export function useFocusAfterWindow(open: boolean): void {
  useEffect(() => {
    if (!open) return
    return () => {
      if (document.activeElement !== document.body) return
      const under = [...document.querySelectorAll<HTMLElement>(`[${KIT_DIALOG_ATTRIBUTE}]`)].at(-1)
      if (under === undefined) focusSidebarToggle(document)
      else under.focus({ preventScroll: true })
    }
  }, [open])
}
```

- Что делает: если кнопки, открывшей окно, уже нет, focus получает окно под ним, а без него — кнопка Sidebar.
- Почему здесь: файла в списке ticket-а нет, он добавлен туда Implementer-ом: hook общий для окон Projects из 400 и для «Link a machine…», которое теперь рисует `MachineDialogs` в `AppShell`.
- Без него: после ⌘B и Esc focus падал бы на `body`, а при открытом First run уходил бы под него.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: проверено в jsdom и в headless Chromium, в Electron — нет.

## 6. Сохранённые слова Masking

Code: `src/renderer/shell/ProjectSettings.tsx:290-293` · key lines: 290

```tsx
    if (wordsSaved?.ok === true) setLoadedWords(words)
    if (wordsSaved !== undefined && !wordsSaved.ok) setFailure(wordsSaved.error)
    // "Edit profile" may hold edits of its own, and it would close with this window.
    else if (!editingProfileNow.current) onClose()
```

- Что делает: принятый список слов становится новой отправной точкой.
- Почему здесь: файл и строка названы в ticket-е.
- Без него: «Edit profile…», открытый во время Save, оставлял окно с вопросом о том, что уже записано.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: отказанный список остаётся правкой, на это есть test.

## 7. Ответ Build team reviewer-а

Code: `src/renderer/shell/ProjectSettings.tsx:300-307` · key lines: 301, 302, 303

```tsx
  const reviewerBuilt = (refused: string | undefined): void => {
    if (refused === undefined && !edited && !editingProfile && tab === 'general') return onClose()
    setReviewer({ busy: false, started: refused === undefined, failure: refused })
    if (tab === 'general') return
    const key = `team-reviewer:${project.id}`
    if (refused === undefined) showToast({ kind: 'success', key, text: `The team reviewer's Session has started on the Canvas of ${project.name}.` })
    else showToast({ kind: 'error', key, text: `Team reviewer: ${refused}` })
  }
```

- Что делает: закрывает окно, только если на экране General без правок. Иначе хранит итог в окне, а на Integrations ещё и показывает toast.
- Почему здесь: файл назван в ticket-е. Секция Team reviewer уходит со страницы вместе с вкладкой, поэтому итог хранит само окно.
- Без него: на Integrations ответ терялся, и Build можно было нажать второй раз.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: поведение изменилось: на Integrations без правок окно остаётся открытым. Закрытому окну ответ ничего не говорит.

## 8. Что считается потерей

Code: `src/renderer/projects/ConnectProject.tsx:241-244` · key lines: 244

```tsx
  const answered = mode !== 'silent' || workflowFolder !== null
  const draftEdited = draft !== null && drafted !== null && fieldsSay(draft) !== fieldsSay(drafted)
  /** What closing would lose: the draft a Session wrote is its work, also when nobody changed it. */
  const unsaved = draftEdited ? 'edits' : draft !== null ? 'draft' : answered ? 'edits' : undefined
```

- Что делает: черновик, который написала Session, — потеря и без правок; слова вопроса тогда называют черновик.
- Почему здесь: файл назван в ticket-е, слова о черновике просит он же.
- Без него: работа Session пропадала от одного Esc.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: черновик, который ещё пишется, закрывается сразу, если ответы не меняли: ticket говорит о написанном.

## 9. Вопрос помнит, куда шли

Code: `src/renderer/projects/useDiscardQuestion.ts:41-52` · key lines: 43, 52

```ts
  const ask = (way: (() => void) | null): void => {
    if (!edited) return (way ?? onClose)()
    asked.current = way
    askedFrom.current = document.activeElement
    setAsking(true)
  }
  const close = (): void => {
    if (asking) keep()
    else ask(null)
  }
  const leave = (way: () => void): void => ask(way)
  const discard = (): void => (asked.current ?? onClose)()
```

- Что делает: спрашивает перед любым выходом и запоминает его: после «Discard» человек попадает туда, куда нажимал.
- Почему здесь: общий вопрос 400 назван в ticket-е; второго механизма нет.
- Без него: «Choose another folder…» и «First-run checks…» бросали правки молча.
- Требование: [Что делаем](../issues/402-окна-projects-поздний-ответ-и-привязка-machine.md#что-делаем)
- Риски и пробелы test-ов: повторный Esc возвращает к полям, как и раньше.

## 10. Что сознательно не меняли

- `LinkMachineDialog.tsx` прежний: изменилось только то, кто его рисует.
- e2e не менялись: прочитаны все, что закрывают Add project или «Link a machine…», нового вопроса ни один не вызывает.

## 11. Как проверено

- `node scripts/vitest-electron.mjs` на шести изменённых файлах с `--repeats 9` — exit 0. Без исправления в них было 30 красных test-ов.
- 453 соседних файла test-ов — exit 0; `gate fast` (lint, typecheck, все unit test-ы) — exit 0.
- 45 mutant-ов: 44 красных. Живой один, на строке, которой diff не касается: `migrating || linking` в `FirstRunChecks.tsx`; Esc под верхним окном не пускает уже само окно из kit.

## Проверить себя

### 1. Почему добавленный Project попадает в список, даже если ответ опоздал?
Ответ: main его уже добавил. Промолчать значило бы показывать список, который расходится с записанным.
Строки: `src/renderer/shell/sidebar/ProjectsSection.tsx:550-559`

### 2. Почему причина отказа зависит от того, видна ли секция, а не от того, скрыт ли Sidebar?
Ответ: в Sidebar может стоять другая секция. Тогда Sidebar виден, а место для причины — нет.
Строки: `src/renderer/shell/sidebar/ProjectsSection.tsx:514-518`

### 3. Почему итог Build хранит окно, а не секция Team reviewer?
Ответ: вкладка Integrations убирает секцию со страницы, и её состояние пропало бы вместе с ответом.
Строки: `src/renderer/shell/ProjectSettings.tsx:300-307`
