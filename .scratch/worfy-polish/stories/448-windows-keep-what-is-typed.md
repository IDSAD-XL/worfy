# Code story — worfy-polish 448: Окна не теряют набранное: Acceptance, карточка Schedule, Pipeline, Epic overview, Add integration

Kind: pr · Epic: worfy-polish · Ticket: 448 · PR: - · Language: ru

## 1. Что было не так

Окна worfy держали набранное внутри той части экрана, где человек печатал. Уходила часть экрана, уходил и текст: комментарий Acceptance, правки карточки Schedule, этапы Pipeline, форма Integration с token. В других местах окно говорило неправду («Saved.» над несохранёнными правками, «no account» при сохранённом аккаунте) или молчало об отказе.

- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)

## 2. Комментарий Acceptance живёт у Ticket-а

Code: `src/renderer/acceptance/useAcceptance.ts:73-85` · key lines: 74, 79, 84

```ts
export function typedFor(store: Pick<AcceptanceStore, 'state' | 'typed'>, row: AcceptanceItemRow): TypedWords | undefined {
  const same = (store.typed[ticketKey(row.ticket)] ?? []).filter((each) => each.text === row.item.text)
  const moved = (each: TypedWords): boolean => {
    const there = rowAt(store.state, `${ticketKey(row.ticket)}\n${each.index}`)
    return there?.kind !== 'item' || there.item.text !== each.text
  }
  return same.find((each) => each.index === row.item.index) ?? same.find(moved)
}

/** The words typed under the number of `row` for an item that is not there any more: read and copied, never sent with it. */
export function keptWords(store: Pick<AcceptanceStore, 'typed'>, row: AcceptanceItemRow): TypedWords[] {
  return (store.typed[ticketKey(row.ticket)] ?? []).filter((each) => each.index === row.item.index && each.text !== row.item.text)
}
```

- Что делает: слова лежат в store окна по Project, Epic и номеру Ticket-а и находятся по тексту пункта. Если пункт получил другой номер, слова идут за ним; если пункт переписан, они показаны под полем и с новым пунктом не отправляются.
- Почему здесь: правило «по тексту, а не по номеру» взято из ticket-а 457 без изменений, поменялось только место хранения.
- Без него: другая строка, свёрнутая группа или уход строки в другую группу стирали комментарий.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слова только в памяти окна, закрытие или перезагрузка их стирает. Настоящий Orchestrator решения не принимал.

## 3. Одна форма карточки Schedule на две вкладки

Code: `src/renderer/assistant/useAssistant.ts:61-72` · key lines: 65, 71

```ts
function takeView(view: AssistantView): void {
  useAssistant.setState((state) => ({
    view,
    closed: stillClosed(state.closed, view),
    filled: Object.fromEntries(Object.entries(state.filled).filter(([id]) => view.proposals.some((proposal) => proposal.id === id))),
  }))
}

/** What stands on the card of the new Schedule `proposalId` now. */
export function keepFilled(proposalId: string, filled: FilledCard): void {
  useAssistant.setState((state) => ({ filled: { ...state.filled, [proposalId]: filled } }))
}
```

- Что делает: карточка записывает свои поля по id предложения; карточка на другой вкладке открывается с ними. Когда предложения в main больше нет, его форма уходит.
- Почему здесь: это store окна Assistant, его читают обе вкладки.
- Без него: Accept на другой вкладке принимал прежний текст.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: карточка изменения существующего Schedule полей для правки не имеет, её это не касается.

## 4. Любой выход из раздела Settings идёт через один вопрос

Code: `src/renderer/settings/settings-window.ts:33-47` · key lines: 34, 44, 46

```ts
/** The window's question over unsaved edits: takes `way` at once when there are none. Null while no window is drawn. */
let ask: ((way: () => void) => void) | null = null

/** The window on screen answers for the ways out of a section; returns what ends that. */
export function askBeforeLeaving(asker: (way: () => void) => void): () => void {
  ask = asker
  return () => {
    if (ask === asker) ask = null
  }
}

function leave(way: () => void): void {
  if (ask === null) way()
  else ask(way)
}
```

- Что делает: Esc, Close, другой раздел, Help ▸ worfy Guide и Keyboard Shortcuts передают сюда свой выход. Без правок он выполняется сразу; с правками окно спрашивает «Close without saving your edits?» и выполняет его после «Discard edits».
- Почему здесь: Guide закрывает Settings снаружи, поэтому проверки внутри окна мало. Это тот же `useDiscardQuestion`, что у Project settings.
- Без него: правки Pipeline пропадали молча.
- Требование: [Добавлено Orchestrator-ом](../issues/448-windows-keep-what-is-typed.md#добавлено-orchestrator-ом-2026-12-25)
- Риски и пробелы test-ов: Reload после конфликта Profile по-прежнему выбрасывает правки, это отдельная явная кнопка.

## 5. Набранное во время Save остаётся

Code: `src/renderer/settings/PipelineSection.tsx:316-324` · key lines: 320, 321

```tsx
      case 'saved': {
        const now = pipeline ?? [...DEFAULT_PIPELINE]
        setRead({ available: true, custom: pipeline !== null, pipeline: now, fingerprint: answer.fingerprint })
        // `rows` are those of the click that wrote. Edited since, the form stays as it stands, over the Profile as it is now.
        const wrote = new Map(pipeline === null ? [] : rows.filter((row) => row.kind === 'check').map((row) => [row.key, row.name]))
        setRows((current) => (current === rows ? now.map((stage) => rowOf(stage, true)) : current.map((row) => ({ ...row, origin: wrote.get(row.key) ?? null }))))
        setOutcome({ kind: 'saved', warning: answer.warning })
        return
      }
```

- Что делает: если форма с момента нажатия Save не менялась, она берёт записанное. Если менялась, остаётся как есть, а имена Check-ов сверяются уже с новым Profile, чтобы вопрос о переименовании считал верно.
- Почему здесь: место названо в ticket-е. «Saved.» видно, только пока форма равна записанному; «Try again» пишет форму, какой она стоит сейчас.
- Без него: ответ записи заменял строки, набранные за это время.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий script Harness-а в test-ах заменён ответами main.

## 6. Save не закрывает окно над выбранным аккаунтом

Code: `src/renderer/shell/ProjectSettings.tsx:306-313` · key lines: 310, 312

```tsx
    setSaving(false)
    if (wordsSaved?.ok === true) setLoadedWords(words)
    if (wordsSaved !== undefined && !wordsSaved.ok) setFailure(wordsSaved.error)
    // Only "Change account" moves the Project to another account: it may stop its Sessions, and asks first.
    else if (unappliedAccounts(accountsNow.current).length > 0) setAccountLeft(true)
    // "Edit profile" may hold edits of its own, and it would close with this window.
    else if (!editingProfileNow.current) onClose()
  }
```

- Что делает: остальное сохранено, окно открыто, строка говорит, какой аккаунт не сменился и что нажать. Выбранный аккаунт теперь правка: Esc спрашивает, вкладка Integrations его не теряет.
- Почему здесь: Save один на всё окно. Сам аккаунт меняет только «Change account»: он может остановить Session-ы и спрашивает об этом.
- Без него: окно закрывалось, будто аккаунт сменился.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: часть Masking в этом файле не тронута, её ведёт ticket 437.

## 7. Раздел Epic overview остаётся открытым над новой версией

Code: `src/renderer/epic-overview/SectionEditor.tsx:176-184` · key lines: 178, 181, 183

```tsx
      const typed = draftOf(file.path)
      // Typed on while «Done» went (worfy-polish ticket 448): the section stays open, over what was just written.
      if (typed === undefined || typed === text) close(heading)
      else if (docSegments(text).length > 1) {
        // Written as several sections, of which the editor would replace one: another «Done» would write the rest twice.
        addClash(file.path, { heading, mine: typed, disk: now })
        closeSection(file.path)
      } else openSection(target.projectId, file.path, { heading, base: lf(sectionText(now.text, heading) ?? ''), version: now.version ?? editing.version }, typed)
      target.onEdited()
```

- Что делает: если черновик отличается от отправленного, раздел остаётся открытым с ним над только что записанной версией, и следующий «Done» её не отвергнет. Если записанный текст разделился на несколько разделов, поздний текст показан как `Your text`.
- Почему здесь: место названо в ticket-е; хранение черновика по Machine, Project и файлу сделал ticket 435.
- Без него: ответ «Done» закрывал раздел и стирал набранное.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: случай с несколькими разделами показывает оба текста, но сам их не сливает.

## 8. Форма Integration спрашивает, token не покидает окно

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:439-448` · key lines: 441, 442

```tsx
  // Typed words only: a way to sign in or a kind of server picked is one press to pick again.
  const edited =
    label !== entry.defaultLabel || headerName !== 'Authorization' || [email, token, url, command, args].some((text) => text !== '') || env.some((row) => row.name !== '' || row.value !== '')
  const typed: Typed = !edited ? null : busy ? 'sent' : 'unsent'
  useEffect(() => {
    onTyped(typed)
    return () => {
      onTyped(null)
    }
  }, [onTyped, typed])
```

- Что делает: форма говорит окну только «есть набранное» или «уже отправлено», без самих слов. Esc, Cancel и «← Catalogue» спрашивают, щелчок мимо ничего не делает. Rename, Choose tools и окно token ведут себя так же.
- Почему здесь: token остаётся в состоянии компонента: ни store, ни диск, ни log его не получают.
- Без него: один щелчок мимо окна выбрасывал заполненную форму.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока main добавляет Integration, Esc и Cancel закрывают окно без вопроса, как и раньше: об ошибке тогда говорит строка Integration.

## 9. Неудачное чтение Model, Effort и очереди повторяется

Code: `src/renderer/session/store.ts:848-862` · key lines: 849, 854, 859

```ts
  useEffect(() => {
    if (!missing) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    const ask = (wait: number): void => {
      void loadControls(sessionId).then((answered) => {
        if (active && !answered) timer = setTimeout(() => ask(Math.min(2 * wait, CONTROLS_RETRY_MAX_MS)), wait)
      })
    }
    ask(CONTROLS_RETRY_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [sessionId, missing])
```

- Что делает: после отказа спрашивает через 1 s, потом вдвое реже, до раза в минуту, пока экран показывает Session и данных нет. Несколько частей экрана делят один вызов.
- Почему здесь: место названо в ticket-е; событие Session, принёсшее данные, останавливает повторы.
- Без него: после одного отказа Model и Effort оставались выключенными, а очередь невидимой до события.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: закончившуюся Session, которой main не знает, окно спрашивает раз в минуту, пока она на экране.

## 10. Отказ виден как toast

Code: `src/renderer/project-panel/go-to-orchestrator.ts:7-11` · key lines: 9

```ts
export function goToOrchestrator(projectId: string): void {
  void openOrchestrator(projectId).then((refused) => {
    if (refused !== undefined) showToast({ kind: 'error', key: `open-orchestrator:${projectId}`, text: `Could not open the Orchestrator: ${refused}`, projectId })
  })
}
```

- Что делает: один путь к Orchestrator-у для заголовка Session, Needs you и In work; отказ говорит причину. Так же сделаны «Send queued», «×», Hide, Show hidden Subagents и «Remove binding».
- Почему здесь: у трёх мест был один вызов и два из них писали только в console.
- Без него: человек нажимал и не видел ничего.
- Требование: [Что происходит и что делаем](../issues/448-windows-keep-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отказы Pull requests и Pipeline из Project panel по-прежнему только в console, ticket их не называет.

## 11. Как проверено

- Test-ы каждого из восьми пунктов красные без исправления; изменённые файлы test-ов с `--repeats 9` зелёные, кроме одного прежнего test-а в `test/unit/product-transcript.test.tsx`: он пишет в общий store под постоянным id, поэтому каждый повтор красный. 65 mutant-ов красные, один уцелевший равносилен исходному коду.
- 230 файлов test-ов затронутых модулей, 5357 test-ов: exit 0. `pnpm typecheck` и eslint на изменённых файлах: exit 0.
- Вид новых вопросов, строк и toast-ов проверен на снимках настоящих компонентов в headless Chromium, в светлой и тёмной теме. Окно Electron, Linked machine и Windows не проверялись.

- Требование: [Готово, когда](../issues/448-windows-keep-what-is-typed.md#готово-когда)

## Проверить себя

### 1. Ticket переписали, и под номером 2 стоит другой пункт. Уйдут ли набранные слова с новым пунктом?
Ответ: нет. `typedFor` ищет по тексту пункта, а слова для прежнего текста отдаёт `keptWords`: их можно только прочитать и скопировать.
Строки: `src/renderer/acceptance/useAcceptance.ts:73-85`

### 2. Почему Guide не закрывает Settings сразу?
Ответ: он передаёт свой выход в `leave`; пока есть правки, окно спрашивает, и Guide откроется только после «Discard edits».
Строки: `src/renderer/settings/settings-window.ts:44-47`

### 3. Что знает окно «Add integration» о token, набранном в форме?
Ответ: только то, что что-то набрано или уже отправлено. Сам token остаётся в состоянии формы.
Строки: `src/renderer/integrations/AddIntegrationDialog.tsx:441-444`
