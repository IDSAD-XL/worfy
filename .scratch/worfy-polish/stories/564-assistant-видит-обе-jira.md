# Code story — worfy-polish 564: Assistant видит все подключённые Jira

Kind: pr · Epic: worfy-polish · Ticket: 564 · PR: - · Language: ru

## 1. Что было не так

Проверка Jira брала один connector, первый подключённый, и считала сайт единственным: вторая работа человека для Assistant не существовала. Project с двумя Integration-ами молча читал первую.

- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)

## 2. Чужой сайт в вызове отклоняется

Code: `src/main/assistant/sources/jira.ts:106-115` · key lines: 110, 112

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

Code: `src/main/assistant/sources/jira-sites.ts:198-206` · key lines: 204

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

Code: `src/main/jira/link.ts:540-544` · key lines: 541, 543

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

## 7. Пустой ответ не считается проверкой

Code: `src/main/assistant/sources/jira-check.ts:152-161` · key lines: 153, 157, 159

```ts
          if (sites.isOn(site.id)) {
            const why = unread()
            if (why === SITE_NOT_GIVEN) {
              lost.add(`${site.id} ${connector.name}`)
              // Another connector gives it: that one is asked next, and nothing failed.
              if (given().some((each) => each.id === site.id)) return void done.delete(site.id)
            }
            if (why !== null) fails.fail(why)
            sites.checked(site.id, Math.min(now, answer?.coveredUntil ?? now))
          }
```

- Что делает: двигает отметку сайта, только когда вход ещё ведёт на него и поиск задач человека удался. Если сайт отдаёт другой connector, спрашивается он. Иначе это неудача с причиной.
- Почему здесь: Ticket требует, чтобы сбой одного сайта ничего не терял. Модель при таком сбое может ответить только пустым списком, а по форме он верный.
- Без него: отметка ушла бы на «сейчас», Settings не показали бы ошибки, а пропущенное не пришло бы никогда.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: удачным считается поиск, который Claude Code не отметил ошибкой; текст ошибки без этой отметки сошёл бы за удачу.

## 8. Чат не обращается к выключенному сайту

Code: `src/main/assistant/sources/jira.ts:157-167` · key lines: 162, 166

```ts
export function offSiteRefusal(input: unknown, { on, off }: { on: readonly JiraSiteInfo[]; off: readonly JiraSiteInfo[] }): { named: string | null } | null {
  if (off.length === 0) return null
  const all = stringsIn(input)
  for (const each of all) {
    const site = siteIn(each, off)
    if (site !== undefined) return { named: siteName(site) }
  }
  const fields = all.filter((each) => each.site)
  const isOn = (each: { text: string; site: boolean }): boolean => siteIn(each, on) !== undefined
  return (fields.length > 0 ? fields.every(isOn) : all.some(isOn)) ? null : { named: null }
}
```

- Что делает: ищет id и адрес выключенного сайта в любой строке вызова. Пока какой-то сайт выключен, вызов должен назвать включённый, иначе он отклоняется.
- Почему здесь: выключенный сайт не спрашивается, а в чате вызовы делает модель. Смотрит на tool-ы connector-ов Jira и собственных server-ов человека с `jira` или `atlassian` в имени: Slack, Confluence и вид Jira в worfy выключатель не держит.
- Без него: чат прочитал бы сайт, который человек выключил, назвав его в ARI, в JSON-строке или не назвав никак.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: имя сайта в обычном тексте задачи тоже отклоняет вызов. На собственный server с другим именем worfy не смотрит.

## 9. Слова поиска не уходят в другую Jira

Code: `src/main/jira/link.ts:436-440` · key lines: 436, 440

```ts
    const another = (now: JiraPlaceNow | null): boolean => list.kind === 'found' && list.place !== undefined && now !== null && !samePlace(list.place, now)
    const refused: OpenEpics = { state: { kind: 'failed', message: 'This Project works with another Jira now, or with another sign-in. Search again.' }, first: false, rows: [], next: null }
    for (let reads = 0; reads < OPEN_EPICS_READS; reads++) {
      const before = this.whereNow(projectId)
      if (another(before)) return refused
```

- Что делает: сравнивает Jira, для которой набраны слова, с той, что у Project-а сейчас. Если она другая, поиск отклоняется до первого вызова.
- Почему здесь: окно стирает слова, когда узнаёт о смене, но может перечитать список раньше. Main знает текущую Integration, её вход и сайт в момент вызова.
- Без него: название из одной компании ушло бы поиском в Jira другой, пока окно ещё не знает о смене.
- Требование: [Что делаем](../issues/564-assistant-видит-обе-jira.md#что-делаем)
- Риски и пробелы test-ов: у Integration с token-ом вместо входа замена token-а на token другой компании не видна.

## 10. Что сознательно не меняли

Проверка Slack, общий дневной лимит и правило `checkSite` остались прежними. Сайт Project-а и выключатели Assistant-а не связаны: у одного сайта может быть Project, а проверка его — выключена.

## 11. Как проверено

- Test-ы, которые называют изменённые файлы, через `node scripts/vitest-electron.mjs`; types, eslint, `check-feature-docs`: exit 0.
- Новые и изменённые test-ы отдельно, по десять повторов.
- Mutant на каждое правило о сайтах, 41 всего: все красные.
- Jira — два fake-сервера на 127.0.0.1, по одному на компанию, с одинаковым номером и ключом epic-а.
- Не запускались: e2e, окно приложения, gate fast, Windows, настоящий connector и настоящая Jira.

## Проверить себя

### 1. Что придёт по сайту, который был выключен месяц, после включения?
Ответ: изменения не дальше последних суток. Отметка переносится на большее из двух: где она стояла и сутки назад.
Строки: `src/main/assistant/sources/jira-sites.ts:198-206`

### 2. Почему при смене сайта Project-а забывается прочитанное, хотя сайты разные?
Ответ: прочитанное лежит по номеру epic-а, а номера двух сайтов совпадают. Иначе под новым сайтом открылся бы epic прежнего.
Строки: `src/main/jira/link.ts:399-417`

### 3. Почему Project с epic-ами In work не спрашивает о сайте, хотя его Integration выключена, а включены две другие?
Ответ: вопрос возможен, только пока In work ничего нет. Дальше чужой сайт отклоняет прежнее правило.
Строки: `src/main/jira/link.ts:540-544`
