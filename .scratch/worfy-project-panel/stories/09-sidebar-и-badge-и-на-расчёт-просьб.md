# Code story — worfy-project-panel 09: Sidebar и badge-и — на один расчёт просьб

Kind: pr · Epic: worfy-project-panel · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Карточка Project-а в sidebar показывала «N busy · N PR need you · N waits» из своего ответа main (`projectPulse`), а
badge-и View button-ов считали каждый своё. Панель Project-а уже считает просьбы (Ask-и) одним hub-ом в main, и число на
вкладке Work могло расходиться с числами в sidebar и на кнопках.

- Требование: [Что происходит](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-происходит)

## 2. Число на карточке — из того же списка, что вкладка Work

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:393-397` · key lines: 394, 395

```tsx
function LiveProjectCard({ pulse, ...card }: Omit<CardProps, 'parts'> & { pulse: ProjectPulse | undefined; onNeedYou: () => void }) {
  const asks = useAsks(card.project.id)
  const parts = pulse === undefined ? undefined : pulseParts(pulse, asks === null ? null : needYouCount(asks.asks))
  return <ProjectCard {...card} parts={parts} />
}
```

- Что делает: карточка Project-а этой Machine читает список Ask-ов тем же `useAsks`, что и `ProjectPanel.tsx`, и
  считает его тем же `needYouCount`, который не берёт «Sent». Второго расчёта нет: обе части окна держат один список
  в `useAskLists`.
- Почему здесь: Ticket называет `ProjectsSection.tsx`; отдельная обёртка — потому что hook можно звать только для
  карточек своей Machine, у Project-ов Linked machine строки живого состояния нет.
- Без него: «N need you» на карточке и на вкладке Work считались бы из разных ответов и могли расходиться.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: пока `asks.get` не ответил, на карточке только «N busy»; это не проверено отдельным test-ом.

## 3. Строка карточки: «N busy» и «N need you»

Code: `src/renderer/projects/useProjectPulse.ts:79-88` · key lines: 83, 85

```ts
export function pulseParts(pulse: Pick<ProjectPulse, 'busy'>, needYou: number | null): PulsePart[] {
  const parts: PulsePart[] = []
  const { busy } = pulse
  if (busy > 0) parts.push({ key: 'busy', text: `${busy} busy`, tone: 'busy', hint: busy === 1 ? '1 Session is in a turn' : `${busy} Sessions are in a turn` })
  if (needYou !== null && needYou > 0) {
    const hint = needYou === 1 ? '1 Ask waits for you in Needs you of the Project panel' : `${needYou} Asks wait for you in Needs you of the Project panel`
    parts.push({ key: 'need-you', text: `${needYou} need you`, tone: 'needs', hint })
  }
  return parts
}
```

- Что делает: строка из двух частей; «N PR need you» и «N waits» ушли. Ключ `need-you` — та часть, щелчок по которой
  открывает разговор Orchestrator-а.
- Почему здесь: Ticket называет `useProjectPulse.ts`; слова подсказки выбраны по ходу, в Ticket-е их нет.
- Без него: карточка показывала бы прежние три числа.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: Ticket, ждущий команду, больше не виден на карточке; его показывает только точка Pipeline.

## 4. Щелчок по «N need you» — разговор Orchestrator-а на Work

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:565-572` · key lines: 567, 569, 570

```tsx
  const openNeedYou = async (machine: string | null, project: ProjectView): Promise<void> => {
    setMessage(undefined)
    const failure = await openProject(machine, project.id)
    if (failure !== undefined) return fail(failure)
    chooseTab(project.id, 'work')
    const refused = await openOrchestrator(project.id)
    if (refused !== undefined) fail(refused)
  }
```

- Что делает: сначала открывает Project, как обычный щелчок по карточке, потом ставит вкладку панели Work и показывает
  разговор Orchestrator-а через `openOrchestrator` из `navigation.ts`. Отказ main выводится тем же сообщением раздела.
- Почему здесь: Ticket называет `navigation.ts` для открытия разговора Orchestrator-а; там уже есть `openOrchestrator`
  палитры, поэтому сам `navigation.ts` не правился. Решение Q49 spec-а — щелчок открывает разговор Orchestrator-а.
- Без него: число было бы только надписью.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: свёрнутую в полосу панель щелчок не разворачивает — выбор по ходу, test-а на него нет.

## 5. Где именно щёлкнули

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:429-429` · key lines: 429

```tsx
        onClick={(event) => (onNeedYou !== undefined && onNeedYouPart(event.target) ? onNeedYou() : onSelect())}
```

- Что делает: у карточки одна кнопка; щелчок по части `[data-pulse="need-you"]` ведёт в разговор, любой другой и Enter
  открывают Project.
- Почему здесь: внутри кнопки карточки не должно быть ничего фокусируемого (test worfy-polish 147 в
  `test/unit/project-pulse-line.test.tsx`), поэтому вторая кнопка внутри не годится.
- Без него: щелчок по числу только открывал бы Project.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: с клавиатуры разговор Orchestrator-а открывается не с карточки, а из палитры.

## 6. Badge-и View button-ов считают Ask-и

Code: `src/renderer/shell/views.tsx:82-112` · key lines: 83, 84, 95, 101, 106, 112

```tsx
export function askCount(ask: Pick<Ask, 'kind' | 'text'>): number {
  if (ask.kind !== 'pull-requests' && ask.kind !== 'checks') return 1
  const count = Number.parseInt(ask.text, 10)
  return Number.isNaN(count) ? 1 : count
}

/** What the Asks of `lists` of the kinds `kinds` stand for, added up. */
function countOf(lists: readonly AskList[], kinds: readonly AskKind[]): number {
  return lists.reduce((sum, list) => sum + list.asks.reduce((own, ask) => own + (kinds.includes(ask.kind) ? askCount(ask) : 0), 0), 0)
}

/** The lists of Asks of every Project of the window's Machine. */
function useEveryProjectAsks(): AskList[] {
  return useAsksOf(useProjects()?.projects.map((project) => project.id) ?? [])
}

/** The list of Asks of the open Project, alone. */
function useOpenProjectAsks(): AskList[] {
  const open = activeProject(useProjects())?.id
  return useAsksOf(open === undefined ? [] : [open])
}

/** Acceptance: the checks Ready to check in every Project — the Ask «N checks are ready» of each. */
function useReadyBadge(): RailBadge | undefined {
  const ready = countOf(useEveryProjectAsks(), ['checks'])
  return ready > 0 ? { tone: 'working', count: ready, label: ready === 1 ? '1 check ready to check' : `${ready} checks ready to check` } : undefined
}

/** Pull requests: the pull requests of the open Project that need you — its Ask «N PRs need you». */
function useNeedYouBadge(): RailBadge | undefined {
  const needYou = countOf(useOpenProjectAsks(), ['pull-requests'])
```

- Что делает: Acceptance и Schedules складывают Ask-и всех Project-ов Machine, Pull requests — открытого. Ask Pull
  requests и Ask Ready to check — по одному на Project, их число стоит в начале текста; остальные Ask-и считаются по
  одному.
- Почему здесь: Ticket называет `views.tsx`; охват (все Project-ы или открытый) — из Ticket-а. Чтение числа из текста —
  выбор по ходу: поля `count` в Ask нет, а `src/shared/asks/asks.ts` вне списка файлов Ticket-а.
- Без него: badge-и считали бы свои источники, а не один расчёт просьб.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: смена слов `asksOf` сломала бы число; test в `test/unit/view-zones.test.tsx` сверяет
  `askCount` со словами `asksOf`. Точка Pipeline осталась на своём правиле по доске.

## 7. Чтение списков нескольких Project-ов

Code: `src/renderer/project-panel/asks-store.ts:65-76` · key lines: 67, 69, 75

```ts
export function useAsksOf(projectIds: readonly string[]): AskList[] {
  // The ids as one string: a new array of the same Projects reads nothing again.
  const key = projectIds.join('\n')
  useEffect(() => {
    const drops = key === '' ? [] : key.split('\n').map(read)
    return () => {
      for (const drop of drops) drop()
    }
  }, [key])
  const byProject = useAskLists((state) => state.byProject)
  return projectIds.flatMap((id) => byProject[id] ?? [])
}
```

- Что делает: читает `asks.get` каждого Project-а тем же `read`, что и `useAsks`, и отдаёт списки, которые окно уже
  держит. Новый массив тех же Project-ов ничего не читает заново.
- Почему здесь: файла нет в списке Ticket-а; это хранилище списков Ask-ов окна, а badge-ам нужен список многих
  Project-ов сразу.
- Без него: badge-ям пришлось бы повторить подписку на `asks.changed` у себя.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: каждый badge и каждая карточка зовут `asks.get` при появлении; main отвечает списком, который
  уже держит, но число вызовов test-ом не ограничено.

## 8. Pulse — только Session-ы

Code: `src/main/claude-home/pulse.ts:227-230` · key lines: 229

```ts
      projects: withRoots.map(({ id }): ProjectPulse => {
        const own = sessions.get(id) ?? []
        return { projectId: id, live: own, busy: own.filter((session) => session.status === 'busy').length }
      }),
```

- Что делает: ответ `projectPulse` несёт только живые и занятые Session-ы; main больше не читает для него PR inbox и
  Stages Pipeline.
- Почему здесь: Ticket называет `pulse.ts`, `src/main/ipc/project-pulse.ts` и `src/shared/ipc/project-pulse.ts`.
- Без него: main считал бы «PR need you» и «waits», которые никто не показывает.
- Требование: [Что строить](../issues/09-sidebar-и-badge-и-на-расчёт-просьб.md#что-строить)
- Риски и пробелы test-ов: `StageHub.current` и `onChange` в `src/main/workflow/stages.ts` остались без пользователя
  в main; они не удалены.

## 9. Как проверено

- Test-ы до кода: правленые `sidebar-all-projects`, `project-pulse-line`, `view-zones`, `view-registry`,
  `schedules-view` и contract `project-pulse` — exit 1, 43 красных.
- После: test-ы 36 файлов затронутых модулей — exit 0 (1004). `pnpm typecheck` и `pnpm lint` — exit 0.
- Мутанты 6 из 6 красные: карточка считает и «Sent», вкладка не ставится на Work, условие щелчка перевёрнуто, Acceptance
  только по открытому Project-у, Pull requests по всем, каждый Ask за один.
- Весь `pnpm test`, gate fast и e2e (`test/e2e/sidebar-rail.spec.ts`) локально не запускались — их гоняет CI.

## Проверить себя

1. Почему число на карточке и на вкладке Work не могут разойтись?
   - Ответ: обе части читают один список Ask-ов окна через `useAsks` и считают его одним `needYouCount`.
   - Строки: `src/renderer/shell/sidebar/ProjectsSection.tsx:394-395`
2. Почему «N need you» — не отдельная кнопка, а место внутри кнопки карточки?
   - Ответ: внутри кнопки карточки не должно быть фокусируемого; щелчок разбирается по цели события.
   - Строки: `src/renderer/shell/sidebar/ProjectsSection.tsx:429`
3. Почему точка Pipeline не перешла на Ask-и?
   - Ответ: Ask-и несут только Ticket-ы, ждущие владельца, а точка должна показывать и Ticket, ждущий команду, —
     то, что карточка перестала считать.
   - Строки: `src/renderer/shell/views.tsx:73-75`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Medium review, two lenses (correctness, spec). No high or med findings.
>
> Noted (low, no fix required):
> - `src/shared/ipc/pr-inbox.ts:18` — the comment on `PR_NEED_YOU` still says these groups make the «N PR need you» of a Project card (`src/main/ipc/project-pulse.ts`); this PR removed that part of the card. Both lenses raised it.
> - `src/shared/asks/who-waits.ts:3` — the header still lists the Project card among the readers of `waitsForPerson`; after this PR only the Pipeline dot reads it.
> - `askCount` parses the leading number of the Ask text; safe today because `asksOf` always writes `plural(n, …)` first, and `test/unit/view-zones.test.tsx:254` builds Asks with the real `asksOf`, so a wording change turns it red.
> - Linked machines on different builds: an older peer may reject a `projectPulse` answer without `prNeedYou`/`waits`; no version-skew rule found, not blocking.
>
> Checked:
> - Spec and ADR-0119: card shows «N busy · N need you» from the same `useAsks` count as the Work tab, «Sent» excluded; «N PR need you» and «N waits» gone; badge scopes (Acceptance and Schedules over all Projects, Pull requests over the open one); Pipeline dot keeps the board rule; the three choices are named in the ticket's result section.
> - `docs/features/app-shell.md` changed paragraphs match the code; `check-feature-docs.mjs` exit 0, `feature-docs-lag.mjs` exit 0, `story-check --head 49f8ed6` exit 0.
> - `pnpm typecheck` exit 0; the changed unit and contract tests via `scripts/vitest-electron.mjs`: 8 files, 207 tests, exit 0.
> - Mutation testing, 4 mutants, all killed (no `chooseTab`; Sent counted on the card; Pull requests badge over all Projects; `askCount` ignores `checks`).
> - Removed `prNeedYou`, `waits` and the `StageHub` subscriptions have no readers left in `src`, `test` or `docs/features`.
>
> Not run by the reviewers: e2e specs, `pnpm lint`, the full `pnpm test` and the gate — left to CI.
>
> Review depth: medium — rules.md default for a UI ticket
> Review tokens: 242127

Code: `src/shared/ipc/pr-inbox.ts:18-18` · key lines: 18

```ts
 * «N PR need you» of a Project card (src/main/ipc/project-pulse.ts).
```

Code: `src/shared/asks/who-waits.ts:3-3` · key lines: 3

```ts
// the dot of the Pipeline (src/shared/ipc/project-pulse.ts, waitsForPerson), the notifications and the attention core
```

Code: `test/unit/view-zones.test.tsx:254-254` · key lines: 254

```tsx
  it('reads the number of the Ask of the pull requests and of Ready to check in asksOf’s own words; any other Ask is one', async () => {
```
