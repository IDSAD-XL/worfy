# Code story — worfy-jira 01: Вид Jira — открыть epic по ключу, начать работу, увидеть story

Kind: pr · Epic: worfy-jira · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Разработчику дали epic в Jira, а в worfy его негде открыть: Integration «Jira and Confluence» давала tools только модели в Session. Нужен
вид, который читает задачу сам, без модели, помнит её после перезапуска и ничего не пишет в Jira. Отсюда три вопроса, на которых
держится код: что приложению вообще разрешено вызвать, что считать ответом Jira, и что остаётся на диске, если во время чтения что-то
изменилось.

- Требование: [Что получает человек](../issues/01-выбрать-epic-и-начать-работу.md#что-получает-человек)

## 2. Приложение вызывает только пять tools чтения

Code: `src/main/jira/client.ts:165-168` · key lines: 166, 168

```ts
  async read<S extends z.ZodType>(tool: JiraReadTool, args: Record<string, unknown>, schema: S): Promise<z.output<S>> {
    if (!JIRA_READ_TOOLS.includes(tool)) throw new Error(`worfy does not call ${String(tool)}: it only reads Jira`)
    const answer = await this.call(tool, args)
    if (answer.ok) return parsed(tool, answer.result, schema)
```

- Что делает: единственный путь клиента к Integration. Имя сверяется с `JIRA_READ_TOOLS` до вызова, и только потом ответ разбирается по схеме.
- Почему здесь: Ticket требует закрытый список и отказ до сети. Проверка стоит в runtime, потому что тип `JiraReadTool` не защищает от приведения типа.
- Без него: любой новый код рядом мог бы вызвать `editJiraIssue` с правами входа человека.
- Требование: [2. Чтение Jira](../issues/01-выбрать-epic-и-начать-работу.md#2-чтение-jira)
- Риски и пробелы test-ов: `IntegrationProxy.request` сам списка не держит: его держит вызывающий, это сказано в комментарии метода. Фильтр tools Project-а к своим вызовам worfy не применяется.

## 3. Ответ незнакомой формы — отказ, а не догадка

Code: `src/main/jira/client.ts:133-148` · key lines: 135, 142, 147

```ts
function parsed<S extends z.ZodType>(tool: JiraReadTool, result: McpToolResult, schema: S): z.output<S> {
  const answer = jsonOf(result)
  const error = refusal.safeParse(answer?.json)
  if (error.success) {
    if (error.data.statusCode === 404) throw new JiraFailed({ kind: 'not-found' })
    if (error.data.statusCode === 401) throw new JiraFailed({ kind: 'sign-in' })
    throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(error.data.message)}`, ...(error.data.statusCode === 400 ? { badRequest: true as const } : {}) })
  }
  if (result.isError === true && answer !== undefined && answer.json === undefined) throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(answer.text)}` })
  const read = schema.safeParse(result.isError === true ? undefined : envelope.safeParse(answer?.json).data?.data)
  if (read.success) return read.data
  // The names of the fields, never a value of the answer.
  const fields = [...new Set(read.error.issues.map((each) => each.path.filter((part) => typeof part === 'string').join('.')))]
  console.warn(`[jira] ${tool} answered in a form worfy does not know: ${fields.join(', ') || 'the whole answer'}`)
  throw new JiraFailed({ kind: 'unknown-form', tool, fields })
}
```

- Что делает: берёт единственный текст ответа, сначала узнаёт в нём ошибку Jira, потом проверяет данные по схеме zod. Лишние поля не мешают, пропавшее или чужое по типу поле даёт отказ `unknown-form`; в журнал идут имена полей, не значения.
- Почему здесь: Ticket просит проверять форму каждого ответа в одном файле; формы сняты с настоящего сайта и лежат в `test/fixtures/jira/`.
- Без него: сменившийся ответ Jira переписал бы хороший snapshot пустым или неверным.
- Требование: [2. Чтение Jira](../issues/01-выбрать-epic-и-начать-работу.md#2-чтение-jira)
- Риски и пробелы test-ов: в снятых ответах нет HTTP 429 и перенесённой задачи; эти случаи дадут общий отказ. Подробную таблицу сбоев строит Ticket 04.

## 4. В JQL попадает только ключ, а story не больше 500

Code: `src/main/jira/client.ts:202-226` · key lines: 203, 203, 208, 218, 225

```ts
  async children(site: JiraSite, key: JiraRef['key']): Promise<JiraIssue[]> {
    const under = `parent = "${jiraKeySchema.parse(key)}" ORDER BY`
    try {
      return await this.search(site, `${under} rank`)
    } catch (error) {
      if (!(error instanceof JiraFailed && error.failure.kind === 'refused' && error.failure.badRequest === true)) throw error
      return this.search(site, `${under} created`)
    }
  }

  private async search(site: JiraSite, jql: string): Promise<JiraIssue[]> {
    const found = new Map<string, JiraIssue>()
    let token: string | undefined
    for (let read = 0; read < JIRA_MAX_PAGES; read++) {
      const answer = await this.read('searchJiraIssuesUsingJql', { cloudId: site.id, jql, maxResults: JIRA_PAGE, view: 'full', fields: FIELDS, ...(token === undefined ? {} : { nextPageToken: token }) }, page)
      for (const each of answer.issues) found.set(each.id, each)
      if (found.size > JIRA_MAX_STORIES || (found.size === JIRA_MAX_STORIES && !answer.isLast)) {
        throw new JiraFailed({ kind: 'refused', message: `This issue has more than ${JIRA_MAX_STORIES} issues under it: worfy does not read that many.` })
      }
      if (answer.isLast) return [...found.values()]
      if (typeof answer.nextPageToken !== 'string' || answer.nextPageToken === token) throw new JiraFailed({ kind: 'unknown-form', tool: 'searchJiraIssuesUsingJql', fields: ['nextPageToken'] })
      token = answer.nextPageToken
    }
    throw new JiraFailed({ kind: 'refused', message: `Jira gave the issues under this one in more than ${JIRA_MAX_PAGES} parts: worfy stopped reading.` })
  }
```

- Что делает: читает задачи под ключом страницами по 100. Ключ проверен по образцу и стоит в кавычках. Если сайт отвечает 400, поиск повторяется один раз с порядком `created`. Повторённый или пропавший token страницы — отказ; больше 500 задач или 20 вызовов — тоже отказ, словами.
- Почему здесь: Ticket описывает страницы через `nextPageToken` и `isLast`. Предел в 500 story взят из замера: по 8000 знаков кириллицы они держат главный поток 44 мс при бюджете 50 мс (ADR-0116). Повтор без `rank` нужен сайтам без Jira Software: это нашёл review.
- Без него: текст вида `X-1 OR project = Y` расширил бы запрос, а поиск без конца держал бы экран.
- Требование: [2. Чтение Jira](../issues/01-выбрать-epic-и-начать-работу.md#2-чтение-jira)
- Риски и пробелы test-ов: 500 story, у каждой описание в 32 000 знаков, держат поток 141 мс: выше бюджета, случай принят как нереальный. Настоящий ответ сайта без `rank` не видели, в test-е он составлен по снятому ответу о неизвестном поле.

## 5. У чтения свой предел времени

Code: `src/main/integrations/proxy.ts:416-430` · key lines: 420, 422, 426

```ts
  async request(id: string, tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<IntegrationAnswer> {
    const over = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<IntegrationAnswer>((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, failure: { kind: 'timeout' } })
        over.abort()
      }, timeoutMs)
    })
    try {
      return await Promise.race([this.answerOf(id, tool, args, over.signal), late])
    } finally {
      clearTimeout(timer)
    }
  }
```

- Что делает: вызывает tool для самого приложения и отдаёт ответ или вид отказа. Предел считает всё ожидание вместе с открытием соединения; после него вызов обрывается.
- Почему здесь: Ticket называет `proxy.ts` и просит открытый метод рядом с закрытым `callTool`: тот отдаёт текст для модели и ждёт до 10 минут.
- Без него: вид узнавал бы причину сбоя по тексту, а человек ждал бы до 10 минут.
- Требование: [2. Чтение Jira](../issues/01-выбрать-epic-и-начать-работу.md#2-чтение-jira)
- Риски и пробелы test-ов: разбор ответа вынесен из `callTool` в `answerOf`; тексты для Sessions держат прежние test-ы `integrations-*`.

## 6. Start work сначала читает всё, потом пишет одним шагом

Code: `src/main/jira/link.ts:93-113` · key lines: 100, 101, 102, 106

```ts
  private async start(projectId: string, id: string, url: string): Promise<JiraScreen> {
    const project = this.deps.project(projectId)
    const { unlinks } = this
    try {
      const { client, store, integration } = this.source(projectId)
      const site = await this.siteOf(client, store, parseJiraRef(url)?.host ?? null)
      const whole = await withComments(client, site, await readEpic(client, site, id, this.deps.now))
      if (whole.epic.id !== id) throw new JiraFailed({ kind: 'unknown-form', tool: 'getJiraIssue', fields: ['id'] })
      this.checkSource(projectId, project, integration)
      if (!this.unlinkedSince(projectId, id, unlinks)) {
        // Another epic may have been started meanwhile, on another site: its settings are kept.
        this.checkSite(store, site)
        store.setSource(integration.id, site)
        store.save({ version: 1, startedAt: whole.readAt, ...store.link(id), ...rowOf(whole.epic) }, whole)
        this.deps.changed(projectId)
      }
      return this.screen(projectId, epicOf(whole))
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }
```

- Что делает: читает задачу, её story и комментарии, сверяет id ответа с запрошенным и лишь затем пишет. `checkSource` ещё раз спрашивает, тот же ли это Project и включена ли Integration. Между последними проверками и записью нет ни одного `await`.
- Почему здесь: Ticket отводит Start work, Unlink и состояние вида файлу `link.ts`. Чтение идёт секунды, и за это время Project могут удалить, Integration выключить, а epic отвязать в другом окне.
- Без него: Unlink во время чтения отменялся бы сам: файлы epic-а вернулись бы на диск.
- Требование: [4. Места, которые нужны следующей Wave](../issues/01-выбрать-epic-и-начать-работу.md#4-места-которые-нужны-следующей-wave)
- Риски и пробелы test-ов: номера Unlink-ов живут в памяти main. Второй процесс worfy с той же папкой данных не рассматривался.

## 7. Link пишется раньше текста команды

Code: `src/main/jira/store.ts:145-157` · key lines: 149, 151, 154

```ts
  save(link: JiraLink, snapshot: JiraSnapshot): void {
    const dir = this.epicDir(link.id)
    const isNew = !existsSync(dir)
    checkVersion(join(dir, 'link.json'))
    checkVersion(join(dir, 'snapshot.json'))
    try {
      write(join(dir, 'link.json'), linkSchema, link)
      write(join(dir, 'snapshot.json'), jiraSnapshotSchema, snapshot)
    } catch (error) {
      if (isNew) removeTree(dir)
      throw error
    }
  }
```

- Что делает: сверяет версии обоих файлов, пишет `link.json`, потом `snapshot.json`. Если вторая запись нового epic-а не удалась, папка удаляется.
- Почему здесь: Ticket отводит чтение и запись файлов `store.ts` и запрещает переписывать файл с незнакомой версией.
- Без него: на диске остался бы текст команды без строки In work, по которой его удаляют.
- Требование: [3. Данные](../issues/01-выбрать-epic-и-начать-работу.md#3-данные)
- Риски и пробелы test-ов: обрыв процесса между двумя записями оставит link без snapshot-а: строка видна, а показ просит открыть epic по ключу.

## 8. Вместе с Project-ом уходит и `jira/`

Code: `src/main/projects/store.ts:163-174` · key lines: 166, 170, 173

```ts
  private withoutJira(ids: readonly string[]): Pick<ProjectsFile, 'jiraLeft'> {
    const left = ids.filter((id) => {
      try {
        removeTree(join(this.dataDir(id), JIRA_DIR))
        return false
      } catch (error) {
        console.warn(`[projects] the Jira files of ${id} could not be deleted; the next try is when the list is next read or changed`, error)
        return true
      }
    })
    return left.length === 0 ? {} : { jiraLeft: left }
  }
```

- Что делает: удаляет `jira/` каждого убранного Project-а и возвращает те, что удалить не вышло. Список их помнит в `jiraLeft` и пробует снова при следующем чтении списка, добавлении или удалении Project-а. `remove` сначала пишет список с этим id и только потом удаляет папку.
- Почему здесь: Ticket называет `remove` в этом файле и требует, чтобы папку, занятую на Windows, удалила следующая попытка, а Project ушёл из списка в любом случае.
- Без него: описания и комментарии команды оставались бы на диске после «Remove from list».
- Требование: [3. Данные](../issues/01-выбрать-epic-и-начать-работу.md#3-данные)
- Риски и пробелы test-ов: занятая папка проверена подменой удаления в test-е, на самой Windows не запускалась.

## 9. В окне Linked machine вид закрыт

Code: `src/renderer/jira/JiraView.tsx:24-29` · key lines: 26

```tsx
export function JiraView({ shown }: { shown: boolean }) {
  const project = activeProject(useProjects())
  if (windowMachine() !== null) return <Closed text="Jira opens only on the machine of the Project for now. Open this Project in worfy there to see its Jira epics." />
  if (project === undefined) return <Closed text="Open a Project to see its Jira epics." />
  return <ProjectJira key={project.id} project={project} shown={shown} />
}
```

- Что делает: в окне, которое показывает Linked machine, рисует только объяснение и не вызывает ни одного канала.
- Почему здесь: каналы `jira.*` помечены `local` и ушли бы в main своей Machine, а не к Project-у на экране.
- Без него: человек увидел бы epic-и Project-а своей Machine под именем чужого.
- Требование: [5. Linked machine до Ticket-а 14](../issues/01-выбрать-epic-и-начать-работу.md#5-linked-machine-до-ticket-а-14)
- Риски и пробелы test-ов: доступ с Linked machine строит Ticket 14.

## 10. Что сознательно не меняли

- Модель не участвует: Triage, Masking и вопросы строит Ticket 15, поэтому и кнопок для них нет.
- Кнопки «Refresh» нет: ключ в поле читает задачу заново, а опрос добавит Ticket 06.
- Комментарии берутся из первого ответа, остальные страницы добавит Ticket 03.
- Проверка Jira у Assistant-а осталась как была.

## 11. Как проверено

- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Пять test-файлов Jira с `--repeats 9` — exit 0, 115 passed.
- Test-ы затронутых модулей одним запуском — exit 0, 3552 passed, 6 skipped.
- 38 mutants до review и 38 после, все красные; выжившим сначала test-ы дописаны.
- 20 снимков экрана в обеих темах просмотрены, они сделаны из разметки приложения без Electron.
- Не запускались: e2e (`test/e2e/jira.spec.ts`), Windows и настоящая Jira.

## Проверить себя

1. Человек нажал Unlink, пока Start work того же epic-а ещё читает Jira. Почему epic не вернётся?
   - Ответ: каждый Unlink получает номер. Start work запомнил последний номер до чтения и перед записью видит, что этот epic отвязали позже, поэтому запись пропускается.
   - Строки: `src/main/jira/link.ts:93-113`
2. Почему `link.json` пишется раньше `snapshot.json`, а не наоборот?
   - Ответ: текст команды без link-а не виден в In work, и удалить его из worfy нечем. Link без текста виден, и его можно отвязать.
   - Строки: `src/main/jira/store.ts:145-157`
3. Jira добавила в ответ новое поле, а старое переименовала. Что увидит человек?
   - Ответ: новое поле не мешает. Переименованное читается как пропавшее: отказ `unknown-form`, прежний snapshot цел.
   - Строки: `src/main/jira/client.ts:133-148`
