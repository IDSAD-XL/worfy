# Code story — worfy-epic-overview 13: Имя Epic-а в разговоре с Orchestrator-ом открывает обзор

Kind: pr · Epic: worfy-epic-overview · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Обзор Epic-а открывался с рамки, из sidebar, из Project panel и из Command palette, но не из разговора с
Orchestrator-ом: имя Epic-а в его ответе было простым текстом. Markdown worfy открывает только адрес http(s) и файл
Project-а, а `<epic>/<NN>` не вёл ни к Epic-у, ни к Ticket-у.

- Требование: [Что строить](../issues/13-имя-epic-а-в-разговоре-с-orchestrator-ом.md#что-строить)

## 2. Что считается именем Epic-а

Code: `src/renderer/markdown/epic-links.ts:30-37` · key lines: 34, 37

```ts
/**
 * A name at a word's start — not after a letter, a digit, `_`, `@`, `/`, `#`, `.` or `-` — with a Ticket's number after
 * `/`, and not followed by what would make it a longer word, a path or a file name. Groups: 1 the name, 2 the number.
 */
const NAME = /(?<![\w@/#.-])([A-Za-z0-9][\w.-]*?)(?:\/(\d{1,4}))?(?![\w/-]|\.\w)/g

/** The same, for the whole of an inline code span. */
const WHOLE = /^([A-Za-z0-9][\w.-]*?)(?:\/(\d{1,4}))?$/
```

- Что делает: находит в тексте слово-кандидат с необязательным `/<номер>`; ссылкой оно станет, только если это имя из
  списка Epic-ов Project-а. Граница слова отсекает путь (`.scratch/<epic>/spec.md`), имя файла (`<epic>.md`) и более
  длинное слово (`<epic>-v2`). `WHOLE` — для `code`: имя должно занимать весь код.
- Почему здесь: Ticket называет новый файл `src/renderer/markdown/epic-links.ts` и образец — `github.ts`, у которого та же
  граница слова для `#123` и `@login`. Точный вид границы — решение реализации, в Ticket-е не записано.
- Без него: слово, похожее на имя, или путь к файлам Epic-а стали бы ссылкой — Ticket требует, чтобы они остались текстом.
- Требование: [Что строить, п. 1 и 2](../issues/13-имя-epic-а-в-разговоре-с-orchestrator-ом.md#что-строить)
- Риски и пробелы test-ов: номер Ticket-а — до четырёх цифр; номер, которого в Epic-е нет, открывает обзор без раскрытого
  Ticket-а — этот случай test не проверяет.

## 3. Где плагин ничего не трогает

Code: `src/renderer/markdown/epic-links.ts:61-78` · key lines: 66, 70, 71, 74

```ts
function walk(node: MdNode, epics: ReadonlySet<string>): void {
  if (!node.children) return
  const children: MdNode[] = []
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      children.push(...tokens(child.value, epics))
      continue
    }
    if (child.type === 'inlineCode' && typeof child.value === 'string') {
      const whole = WHOLE.exec(child.value.trim())
      children.push(whole !== null && whole[1] !== undefined && epics.has(whole[1]) ? link(whole[1], whole[2], [child]) : child)
      continue
    }
    if (!UNTOUCHED.has(child.type)) walk(child, epics)
    children.push(child)
  }
  node.children = children
}
```

- Что делает: обходит дерево markdown; текст разбирает на текст и ссылки, `code` с именем целиком оборачивает в ссылку
  (код остаётся кодом внутри неё), а в ссылку, блок кода, raw HTML и картинку не заходит (`UNTOUCHED`).
- Почему здесь: Ticket требует, чтобы блок кода и ссылка остались нетронутыми, а имя в `code` стало ссылкой; так же устроен
  обход в `github.ts`.
- Без него: ссылка внутри ссылки — недопустимый HTML, а пример команды в блоке кода получил бы ссылку посреди кода.
- Требование: [Что строить, п. 1 и 2](../issues/13-имя-epic-а-в-разговоре-с-orchestrator-ом.md#что-строить)
- Риски и пробелы test-ов: mutant без `link` в `UNTOUCHED` — красный; `linkReference` и `html` проверены только образцом
  `github.ts`.

## 4. Имена Epic-ов только в Transcript-е Orchestrator-а

Code: `src/renderer/session/Transcript.tsx:132-151` · key lines: 139, 140, 141, 143, 147

```tsx
/**
 * Reads the Epics of Project `projectId` from the shared workflow model and hands the Transcript what its answers link
 * them with; undefined while the model has no Epic. Drawn only in the Orchestrator's Transcript, so no other one reads
 * the Project list or the workflow; it draws nothing, so the rows are not drawn anew when it comes. The names keep their
 * Set while they stay the same: a delta of the model that changes a Ticket does not parse the answers again.
 */
function EpicNames({ projectId, onLinks }: { projectId: string; onLinks: (links: EpicLinks | undefined) => void }): null {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const names = model?.epics.map((epic) => epic.epic).join('\n') ?? ''
  const links = useMemo<EpicLinks | undefined>(
    () => (names === '' ? undefined : { epics: new Set(names.split('\n')), open: (epic, ticket) => openEpicOverview(projectId, epic, 'view', ticket) }),
    [projectId, names],
  )
  useEffect(() => {
    onLinks(links)
    return () => onLinks(undefined)
  }, [links, onLinks])
  return null
}
```

- Что делает: берёт имена Epic-ов из общей модели workflow (`useWorkflow`, только чтение) и отдаёт Transcript-у набор
  имён и действие щелчка — `openEpicOverview` с `'view'`, чтобы Esc вернул в разговор. Компонент рисуется, только когда
  у Transcript-а включён prop `epicLinks`; ответы получают набор через context.
- Почему здесь: Ticket называет `Transcript.tsx` местом, где плагин включается, и `useWorkflow.ts` — источником имён.
  Компонент без разметки вместо hook-а — решение реализации: hook пришлось бы звать в каждом Transcript-е, а так другие
  Session-ы не читают ни список Project-ов, ни workflow, и строки не перерисовываются заново, когда имена приходят.
- Без него: в разговоре не было бы списка имён, а набор, собранный заново на каждую delta модели, заставлял бы разбирать
  все ответы снова при каждом изменении Ticket-а.
- Требование: [Где в коде](../issues/13-имя-epic-а-в-разговоре-с-orchestrator-ом.md#где-в-коде)
- Риски и пробелы test-ов: пока модель workflow не прочитана, имена остаются текстом и становятся ссылками после
  ответа `workflow.open`.

## 5. Кто включает плагин

Code: `src/renderer/session/SessionView.tsx:440-444` · key lines: 443

```tsx
        onFork={readOnly === null && !product && (vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR ? fork : undefined}
        attachmentLines={(view?.vendor ?? savedVendor ?? UNNAMED_VENDOR) !== UNNAMED_VENDOR}
        masking={masking}
        epicLinks={orchestratorNode || orchestrator !== undefined}
      />
```

- Что делает: включает ссылки на Epic-и для Node Orchestrator-а — по Layout (`orchestratorNode`) или по view
  Orchestrator-а, пока Layout не прочитан.
- Почему здесь: Transcript сам не знает, чей он; это знает только `SessionPanel`. Файла нет в «Где в коде» Ticket-а —
  строка добавлена, потому что иначе плагин нечем включить.
- Без него: ссылок не было бы нигде; с `true` они были бы во всех Session-ах — оба mutant-а красные.
- Требование: [Что строить, п. 3](../issues/13-имя-epic-а-в-разговоре-с-orchestrator-ом.md#что-строить)
- Риски и пробелы test-ов: Product Session рисует свой чат отдельной веткой `Item` и плагин не получает; test на неё нет.

## 6. Обзор, открытый на Ticket-е

Code: `src/renderer/epic-overview/TicketsTab.tsx:250-259` · key lines: 251, 252, 257, 258

```tsx
  const [limit, setLimit] = useState(() => {
    const at = openTicket === null ? -1 : waves.flatMap((wave) => wave.list).findIndex((ticket) => ticket.num === openTicket)
    return Math.max(TICKETS_PAGE, at + 1)
  })
  // The Ticket the overview was opened on, scrolled into view once its row is drawn.
  useEffect(() => {
    if (openTicket === null) return
    const row = list.current?.querySelector<HTMLElement>(`[data-testid="epic-overview-ticket"][data-num="${openTicket}"]`)
    row?.scrollIntoView?.({ block: 'start' })
  }, [openTicket])
```

- Что делает: первая часть списка дорисовывается до нужного Ticket-а (список рисуется частями по `TICKETS_PAGE`), его
  строка начинается раскрытой (`startsOpen`) и прокручивается в вид. `openEpicOverview` получил четвёртый аргумент
  `ticket`, `EpicOverviewView` с ним начинает с вкладки Tickets.
- Почему здесь: Ticket требует, чтобы `<epic>/<NN>` открывал обзор с раскрытым Ticket-ом на вкладке Tickets; бриф велит
  открывать обзор через существующий `open.ts`, без второго входа. `open.ts`, `EpicOverview.tsx` и `TicketsTab.tsx` в «Где
  в коде» не названы.
- Без него: Ticket за пределами первых 20 не был бы нарисован, и раскрывать было бы нечего.
- Требование: [Что строить, п. 1](../issues/13-имя-epic-а-в-разговоре-с-orchestrator-ом.md#что-строить)
- Риски и пробелы test-ов: прокрутку jsdom не выполняет — test проверяет раскрытие и текст Ticket-а, не положение
  прокрутки. Части рисуются только при IntersectionObserver; test Epic-а из 30 Ticket-ов подставляет его и проверяет, что
  нарисованы ровно Ticket-ы 1–25 и 25-й раскрыт (review r1: без этого mutant «всегда `TICKETS_PAGE`» оставался зелёным).

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/markdown-epic-links.test.tsx` — сначала exit 1 (7 из 11 красные), после —
  exit 0; после review r1 — 12 test-ов, exit 0.
- Все test-ы, которые импортируют затронутые модули (`Markdown`, `Transcript`, `SessionView`, `epic-overview/open`,
  `EpicOverview`, `TicketsTab`), и названные Ticket-ом `markdown`, `markdown-github`, `orchestrator-transcript` — 40
  файлов, 1034 test-а, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, все красные: `epicLinks` всегда включён в `SessionView`, всегда выключен, строка Ticket-а не раскрыта, текст
  ссылки не исключён из разбора; после review r1 — первая часть списка всегда `TICKETS_PAGE`.

## Проверить себя

1. Почему в Session, которая не Orchestrator, ответы не читают модель workflow вовсе?
   - Ответ: имена читает компонент `EpicNames`, а он рисуется только при включённом prop `epicLinks`; `SessionView`
     включает его лишь для Node Orchestrator-а.
   - Строки: `src/renderer/session/Transcript.tsx:139`, `src/renderer/session/SessionView.tsx:443`
2. Ответ содержит `.scratch/<epic>/spec.md`. Почему имя Epic-а в этом пути не станет ссылкой?
   - Ответ: перед именем стоит `/`, а граница слова не допускает `/` перед именем; к тому же за именем идёт `/` без
     номера.
   - Строки: `src/renderer/markdown/epic-links.ts:34`
3. Что не даст разобрать ответы заново, когда Ticket Epic-а сменил статус?
   - Ответ: набор имён строится из строки имён, а не из массива Epic-ов модели; delta по Ticket-у меняет массив, но не
     строку, и набор остаётся тем же объектом.
   - Строки: `src/renderer/session/Transcript.tsx:141`, `src/renderer/session/Transcript.tsx:143`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> PR #2842 (worfy-epic-overview 13), head cfa779f0e, rework r1 checked by the orchestrator on the delta (range-diff: two commits unchanged, one new test-only commit, test/unit/markdown-epic-links.test.tsx +41).
> - The med finding is fixed: a test with an IntersectionObserver stub opens a 30-Ticket Epic through the link `shop-checkout/25` in the Orchestrator's Transcript and asserts Tickets 1–25 are drawn, row 25 expanded and its text read; the reviewer's mutant on TicketsTab.tsx:252 (`TICKETS_PAGE` only) is red with it (implementer's run, exit 1 with the mutant, exit 0 without). 40 test files, typecheck, lint, story-check exit 0.
>
> Review depth: medium — ticket default (delta check by the orchestrator)
> Review tokens: not measured
