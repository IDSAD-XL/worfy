# Code story — worfy-polish 397: Редактор Schedule не выбрасывает набранный текст

Kind: pr · Epic: worfy-polish · Ticket: 397 · PR: - · Language: ru

## 1. Что было не так

Esc и Cancel закрывали редактор Schedule без вопроса, и набранный Prompt пропадал. А «Edit…» на карточке Assistant-а при одном неверном поле открывал исходный текст Assistant-а вместо того, что переписал человек.

- Требование: [Что происходит](../issues/397-редактор-schedule-не-выбрасывает-набранное.md#что-происходит)

## 2. Когда спрашивать

Code: `src/renderer/projects/useDiscardQuestion.ts:32-41` · key lines: 33, 35, 39

```ts
  const close = (): void => {
    if (!edited) return onClose()
    if (!asking) askedFrom.current = document.activeElement
    setAsking(!asking)
  }
  const answerByEdit = (): void => {
    askedFrom.current = null
    setAsking(false)
  }
  return { asking, close, answerByEdit, cancelButton }
```

- Что делает: без правок закрывает окно, с правками спрашивает, второй Esc снимает вопрос. Новая правка — тоже ответ, и focus остаётся у того, кто печатает.
- Почему здесь: ticket просит один общий код с Edit profile, а не вторую копию. Код вынут оттуда без изменения поведения.
- Без него: у двух окон были бы два вопроса, которые разойдутся.
- Требование: [Что делаем](../issues/397-редактор-schedule-не-выбрасывает-набранное.md#что-делаем)
- Риски и пробелы test-ов: каждую ветку держат test-ы обоих окон; настоящее окно Electron не запускалось.

## 3. Редактор спрашивает

Code: `src/renderer/schedules/ScheduleEditor.tsx:299-306` · key lines: 299, 302, 305

```tsx
  const { asking, close: closeOrAsk, answerByEdit, cancelButton } = useDiscardQuestion({ edited: state.edited, onClose })
  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) closeOrAsk()
  }
  const set: ScheduleForm['set'] = (...change) => {
    answerByEdit()
    state.set(...change)
```

- Что делает: Esc и Cancel идут через общий вопрос; пока идёт Accept или Save, окно не закрывается и не спрашивает. Любая правка поля снимает вопрос.
- Почему здесь: ticket называет `close` этого файла местом потери.
- Без него: Prompt до 20 000 символов пропадает по одному нажатию.
- Требование: [Что делаем](../issues/397-редактор-schedule-не-выбрасывает-набранное.md#что-делаем)
- Риски и пробелы test-ов: порядок дней недели, снятых и отмеченных заново, может считаться правкой: вопрос будет лишним, но текст не пропадёт.

## 4. Форма открывается с тем, что набрано

Code: `src/renderer/schedules/schedule-form.ts:202-208` · key lines: 203, 206, 208

```ts
  const base: ScheduleFields | undefined = schedule ?? draft?.fields
  const [opened] = useState<Form>(() => draft?.filled?.form ?? formOf(base, timeZone, openProject))
  const [form, setForm] = useState(opened)
  /** The fields differ from what the form opened with. */
  const edited = JSON.stringify(form) !== JSON.stringify(opened)
  // A rule the person has not touched stays the Schedule's own, as it was written.
  const [ruleTouched, setRuleTouched] = useState(draft?.filled?.ruleTouched ?? base === undefined)
```

- Что делает: берёт форму карточки, если она есть, иначе поля Schedule. С этой же отправной точкой сравнивает правки.
- Почему здесь: форму держат и карточка, и редактор, через один `useScheduleForm`.
- Без него: пустое время нельзя передать как готовые поля Schedule, и редактор открыл бы чужой текст.
- Требование: [Что делаем](../issues/397-редактор-schedule-не-выбрасывает-набранное.md#что-делаем)
- Риски и пробелы test-ов: проверены пустое время и порог 0; остальные неверные поля идут тем же путём.

## 5. Карточка отдаёт форму целиком

Code: `src/renderer/assistant/ScheduleProposalCard.tsx:94-94` · key lines: 94

```tsx
  const edit = (): void => editScheduleDraft({ ...draft, filled: { form: state.form, ruleTouched: state.ruleTouched }, onAccepted: () => void dismissProposal(proposal.id) })
```

- Что делает: передаёт поля Assistant-а как основу и форму человека поверх них, вместе с отметкой, тронуто ли расписание.
- Почему здесь: файл назван в ticket-е, раньше здесь стояло `state.fields ?? fields`.
- Без него: Accept в редакторе принял бы Prompt, который человек уже заменил.
- Требование: [Что делаем](../issues/397-редактор-schedule-не-выбрасывает-набранное.md#что-делаем)
- Риски и пробелы test-ов: test доводит дело до Accept и сверяет отправленные поля, в том числе alias модели.

## 6. Что сознательно не меняли

- Вид и поведение Edit profile: снимки вопроса до и после совпали побайтно в обеих темах.
- Prepare a Session, Add project и Project settings теряют текст так же; они названы в «Итоге» ticket-а.

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на трёх изменённых файлах с `--repeats 9` — exit 0; на test-ах Schedules, Assistant, Projects и исходников, 88 файлов, — exit 0. На прежнем коде 6 test-ов красные.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 21 mutant красный. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему новая правка сбрасывает место, откуда спросили?
Ответ: иначе после снятия вопроса focus прыгнул бы в прежнее поле, пока человек печатает в другом.
Строки: `src/renderer/projects/useDiscardQuestion.ts:37-39`

### 2. Почему правки сравниваются с формой, с которой окно открылось, а не с полями Assistant-а?
Ответ: правки, сделанные на карточке, остаются на ней. Закрыть редактор, где ничего не меняли, ничего не теряет, и спрашивать не о чем.
Строки: `src/renderer/schedules/schedule-form.ts:203-206`

### 3. Зачем карточка передаёт отметку о расписании?
Ответ: нетронутое расписание берётся из полей Assistant-а как было. Без отметки пустое время не дало бы ошибки, и ушло бы прежнее расписание.
Строки: `src/renderer/schedules/schedule-form.ts:202-208`
