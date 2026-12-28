# Code story — worfy-polish 564: Assistant видит все подключённые Jira

Kind: pr · Epic: worfy-polish · Ticket: 564 · PR: - · Language: ru

## 1. Что было не так

Проверка Jira брала один connector, первый подключённый, и считала сайт единственным: вторая работа человека для Assistant не существовала. Project с двумя Integration-ами молча читал первую.

- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)

## 2. Чужой сайт в вызове отклоняется

Code: `src/main/assistant/sources/jira.ts:97-106` · key lines: 101, 103

```ts
export function siteGuard(site: JiraSiteInfo): (tool: string, input: Record<string, unknown>) => string | null {
  const own = new Set([site.id, site.url, `${site.url}/`, siteName(site)])
  return (tool, input) => {
    if (tool === JIRA_SITES_TOOL || tool === 'atlassianUserInfo') return null
    if (typeof input.cloudId !== 'string' || !own.has(input.cloudId)) return `This check reads one Jira site: use the cloudId ${site.id}.`
    const issue = input.issueIdOrKey
    if (issue !== undefined && (typeof issue !== 'string' || !/^(?:[A-Za-z][A-Za-z0-9_]*-)?\d+$/u.test(issue))) return 'Name the issue by its key alone.'
    return null
  }
}
```

- Что делает: перед каждым вызовом tool-а сверяет `cloudId` с сайтом этой проверки. Другой сайт, пропущенный `cloudId` и issue адресом вместо ключа отклоняются.
- Почему здесь: Ticket требует свою отметку и свой сайт у каждого пункта; файл назван в разделе «Где в коде». Модель читает текст, который мог написать кто угодно, поэтому правило стоит в коде.
- Без него: проверка одного сайта могла бы прочитать другой, в том числе выключенный, и записать его пункты под чужим именем.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: что настоящий connector принимает эти формы `cloudId`, test-ы не показывают: вызовов к Jira не было.

## 3. Включённый снова сайт не приносит всю паузу

Code: `src/main/assistant/sources/jira-sites.ts:185-193` · key lines: 191

```ts
  setOn(id: string, on: boolean): void {
    const site = this.read().sites[id]
    if (site === undefined) throw new Error('worfy does not know this Jira site')
    if (site.on === on) return
    this.edit((state) => {
      const { url, told, succeededAt } = site
      state.sites[id] = { url, told, on, succeededAt: on ? Math.max(succeededAt, this.now() - FIRST_CHECK_LOOKBACK_MS) : succeededAt }
    })
  }
```

- Что делает: хранит выключатель сайта. При включении отметка переносится не дальше чем на сутки назад, а счёт неудач начинается заново.
- Почему здесь: раздел «Готово, когда» требует начинать с последних суток.
- Без него: сайт, выключенный на месяц, принёс бы все изменения месяца сразу.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: выключатели не переезжают на другую Machine пары.

## 4. Прежние пункты не рассказываются второй раз

Code: `src/main/assistant/core/attention-core.ts:256-262` · key lines: 260, 261

```ts
  private underFormerId(event: AttentionEvent, glue: Glue): AttentionEvent {
    const { formerId } = event
    if (formerId === undefined) return event
    const subject = { ...event.subject, id: formerId }
    const known = [...this.everyScope(event.projectId)].some((scope) => this.readable(scope)?.items.some((item) => sameSubject(item.subject, subject) && glue.same(item)) === true)
    return known ? { ...event, id: formerId, subject } : event
  }
```

- Что делает: у события с новым id ищет прежний пункт с id без сайта. Если такой есть и он того же сайта, событие получает прежний id.
- Почему здесь: Ticket оставляет прежние пункты за их сайтом. Id сменился, потому что один ключ на двух сайтах — два пункта.
- Без него: первая проверка после обновления рассказала бы заново всё, что нашла за прошлые сутки.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: пункт, который ядро уже удалило, узнать нельзя: он пришёл бы как новый, если снова попал в окно проверки.

## 5. Project не берёт первую Integration сам

Code: `src/main/jira/link.ts:534-538` · key lines: 535, 537

```ts
  private severalOn(store: JiraStore, on: readonly Integration[]): boolean {
    if (on.length < 2 || on.some((each) => each.id === store.settings()?.integrationId)) return false
    const { links, newer } = store.links()
    return links.length + newer === 0
  }
```

- Что делает: говорит, что включено несколько Integration-ов, прежнего выбора среди них нет и In work ничего нет. Тогда чтение останавливается вопросом.
- Почему здесь: Ticket называет место, где молча бралась первая Integration.
- Без него: поиск и epic-и пошли бы в Jira той компании, чья Integration стоит в списке первой.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: после Start work вопроса нет, действует прежнее правило `checkSite`.

## 6. Смена сайта забывает прочитанное

Code: `src/main/jira/link.ts:399-417` · key lines: 404, 408, 410

```ts
  async chooseSite(projectId: string, integrationId: string, siteId: string): Promise<JiraScreen> {
    const project = this.deps.project(projectId)
    const integration = this.on(projectId).find((each) => each.id === integrationId)
    try {
      if (integration === undefined) throw new JiraFailed({ kind: 'off' })
      const site = (await this.clientOf(projectId, integration).sites()).find((each) => each.id === siteId)
      if (site === undefined) throw refuse('This sign-in does not reach that site any more.')
      this.checkSource(projectId, project, integration)
      const store = this.store(projectId)
      this.checkSite(store, site)
      const before = store.settings()
      if (before?.integrationId !== integrationId || before.site.id !== siteId) this.readings.dropAll(projectId)
      this.setSource(projectId, store, integrationId, site)
    } catch (error) {
      throw error instanceof JiraFailed ? new Error(jiraFailureText(error.failure, this.deps.now())) : error
    }
    this.deps.changed(projectId)
    return this.screen(projectId, null)
  }
```

- Что делает: спрашивает у Integration её сайты, не принимает чужой и не меняет сайт, пока epic In work. При смене кончает чтения и забывает прочитанное.
- Почему здесь: «После Start work сайт меняется по прежним правилам» — для этого `checkSite` вызывается до записи.
- Без него: epic прежнего сайта с тем же номером открылся бы под новым сайтом.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: окна проверены отрисовкой в test-ах, собранное приложение не запускалось.

## 7. Что сознательно не меняли

Проверка Slack, общий дневной лимит и правило `checkSite` остались прежними. Сайт Project-а и выключатели Assistant-а не связаны: у одного сайта может быть Project, а проверка его — выключена.

## 8. Как проверено

- Test-ы, которые называют изменённые файлы, через `node scripts/vitest-electron.mjs`; types, eslint, `check-feature-docs`: exit 0.
- Новые и изменённые test-ы отдельно, по десять повторов.
- Восемь mutant-ов правил о сайтах: все красные.
- Jira — два fake-сервера на 127.0.0.1, по одному на компанию, с одинаковым номером и ключом epic-а.
- Не запускались: e2e, окно приложения, gate fast, Windows, настоящий connector и настоящая Jira.

## Проверить себя

### 1. Что придёт по сайту, который был выключен месяц, после включения?
Ответ: изменения не дальше последних суток. Отметка переносится на большее из двух: где она стояла и сутки назад.
Строки: `src/main/assistant/sources/jira-sites.ts:185-193`

### 2. Почему при смене сайта Project-а забывается прочитанное, хотя сайты разные?
Ответ: прочитанное лежит по номеру epic-а, а номера двух сайтов совпадают. Иначе под новым сайтом открылся бы epic прежнего.
Строки: `src/main/jira/link.ts:399-417`

### 3. Почему Project с epic-ами In work не спрашивает о сайте, хотя его Integration выключена, а включены две другие?
Ответ: вопрос возможен, только пока In work ничего нет. Дальше чужой сайт отклоняет прежнее правило.
Строки: `src/main/jira/link.ts:534-538`
