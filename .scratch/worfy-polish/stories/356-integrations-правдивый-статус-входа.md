# Code story — worfy-polish 356: Integrations: статус входа говорит правду после закрытого окна входа и после перезапуска

Kind: pr · Epic: worfy-polish · Ticket: 356 · PR: - · Language: ru

## 1. Что было не так

После закрытого окна входа строка с отозванным входом показывала «Signed in» и теряла кнопку Sign in. Token, введённый при ответе 503, после
перезапуска worfy показывался как «Sign-in needed», хотя уже работал, а Test был выключен.

- Требование: [Что происходит](../issues/356-integrations-правдивый-статус-входа.md#что-происходит)

## 2. Неудачный вход возвращает прежнюю строку

Code: `src/renderer/integrations/IntegrationsSection.tsx:276-294` · key lines: 277, 283, 291, 293

```tsx
  const signIn = async (id: string): Promise<void> => {
    const before = tools[id]
    setTools((was) => ({ ...was, [id]: { state: 'checking' } }))
    const result = await call('integrations.signIn', { projectId: project.id, id })
    if (!result.ok) {
      setProblem(result.error)
      // A code the service refused costs the tokens kept before: main says whether they are still there.
      const read = await call('integrations.status', { projectId: project.id })
      const now = read.ok ? read.value.statuses.find((each) => each.id === id) : undefined
      if (now !== undefined) {
        setStatuses((was) => ({ ...was, [id]: now.status }))
        follow(id, now.kept)
      }
      setTools((was) => {
        // An answer of the service or a Sign out that came meanwhile is newer than what the row showed before.
        if (was[id]?.state !== 'checking') return was
        const rest = Object.fromEntries(Object.entries(was).filter(([key]) => key !== id))
        return before?.state === 'known' && now?.status.state !== 'needs-sign-in' ? { ...rest, [id]: before } : rest
      })
```

- Что делает: запоминает ответ сервиса до входа, после неудачи читает статус заново и, если сохранённый вход цел, возвращает прежний ответ. Если строка уже не «checking», её изменил новый ответ или Sign out, и она остаётся как есть.
- Почему здесь: `src/renderer/integrations/IntegrationsSection.tsx` назван в «Где в коде»; ticket требует вернуть то, что строка показывала до нажатия.
- Без него: строка берёт статус, прочитанный при открытии раздела. А если сервис отказал в коде и token-ы стёрты, строка говорила бы «Signed in».
- Требование: [Что делаем](../issues/356-integrations-правдивый-статус-входа.md#что-делаем)
- Риски и пробелы test-ов: ответ до входа мог устареть, пока окно было открыто; Test спросит сервис заново.

## 3. Main спрашивает сервис о сохранённом token-е

Code: `src/main/ipc/integrations.ts:571-592` · key lines: 576, 578, 579, 584

```ts
    defineHandler(integrationsTools, async ({ projectId, id }, { event }) => {
      dataDirOf(projectId)
      const machine = store()
      const integration = integrationOf(id)
      const known = statusOf(machine, integration, errors)
      const token = machine.secret(id, 'access')
      // Without its secret the service would only refuse: nothing is started for it. A kept token is for the service to judge.
      if (known.state === 'needs-sign-in' && !(checksToken(integration) && token !== undefined)) return { status: known, ...keptOf(machine, id, known), tools: null, hidden: [] }
      const record = async (status: CheckedStatus): Promise<void> => (isRemoteCall(event) ? undefined : recordAnswer(machine, integration, token, status))
      const proxy = proxyOf()
      try {
        const tools = await proxy.serviceToolsOf(id)
        const after = proxy.status(id)
        if (after !== null) await record(after.status)
        const status = after?.status ?? { state: 'signed-in' as const }
        // A list kept from before a refused sign-in is not this answer's: the row shows the sign-in, not old tools.
        return { status, ...keptOf(machine, id, status), tools: status.state === 'signed-in' ? tools.map(toolInfo) : null, hidden: after?.hidden ?? [] }
      } catch (error) {
        const after = proxy.status(id)
        const status = after !== null && after.status.state !== 'signed-in' ? after.status : { state: 'error' as const, message: error instanceof Error ? error.message : 'the service did not list its tools' }
        await record(status)
        return { status, ...keptOf(machine, id, status), tools: null, hidden: after?.hidden ?? [] }
```

- Что делает: без token-а отвечает «Sign-in needed», как раньше; с сохранённым token-ом спрашивает сервис и записывает его ответ. Для вызова с Linked machine не записывает ничего: канал `read` (ADR-0066, пункт 3).
- Почему здесь: `src/main/ipc/integrations.ts` назван в «Где в коде»; ticket называет `integrations.tools`.
- Без него: Test после перезапуска отвечал бы «Sign-in needed», не спросив сервис.
- Требование: [Что делаем](../issues/356-integrations-правдивый-статус-входа.md#что-делаем)
- Риски и пробелы test-ов: main не отличает непроверенный token от отвергнутого, поэтому Test спросит и об отвергнутом: ответ 401 оставит «Sign-in needed».

## 4. Запись входа

Code: `src/main/ipc/integrations.ts:386-399` · key lines: 387, 389, 390, 392, 395

```ts
  const recordAnswer = async (machine: IntegrationStore, integration: Integration, token: string | undefined, status: CheckedStatus): Promise<void> => {
    if (!checksToken(integration) || !isCurrentToken(machine, integration.id, token)) return
    // Read anew: a check that ran meanwhile may have recorded the sign-in, with its account.
    const unchecked = machine.get(integration.id)?.signIn === null
    if (status.state === 'signed-in' || unchecked) errors.delete(integration.id)
    if (!unchecked) return
    if (status.state === 'error') errors.set(integration.id, status.message)
    if (status.state !== 'signed-in') return
    try {
      await verifyTokenSignIn(machine, integration.id, { check: async () => ({ status: { state: 'signed-in' }, transient: false }) })
    } catch (error) {
      console.warn(`[integrations] ${integration.id}: the sign-in could not be recorded: ${error instanceof Error ? error.name : 'an error'}`)
    }
  }
```

- Что делает: если token тот же: после удачи забывает прошлую ошибку и, когда записи о входе нет, пишет её через `verifyTokenSignIn`; ошибку о непроверенном token-е запоминает как его последнюю проверку.
- Почему здесь: вход пишет та же функция, что и при вводе token-а, поэтому у Basic сохраняется e-mail; второй запрос к сервису не идёт.
- Без него: после перезапуска работающий token снова показывался бы как «Sign-in needed», а ошибка 503 была бы видна только в Project settings.
- Требование: [Что делаем](../issues/356-integrations-правдивый-статус-входа.md#что-делаем)
- Риски и пробелы test-ов: имя аккаунта `gh` здесь неизвестно и не записывается. Работа одной Session вход не записывает.

## 5. Test в меню

Code: `src/renderer/integrations/IntegrationsSection.tsx:520-522` · key lines: 520

```tsx
                    <MenuItem disabled={!entry.enabled || (status.state === 'needs-sign-in' && !(checksToken(integration) && kept.has(id)))} onClick={() => void test(id)} testId="integration-test">
                      Test
                    </MenuItem>
```

- Что делает: включает Test при «Sign-in needed», если сохранён token, который можно проверить по http.
- Почему здесь: поле `kept` уже приходило из main для Sign out; ticket требует доступный Test.
- Без него: token пришлось бы вводить заново.
- Требование: [Что делаем](../issues/356-integrations-правдивый-статус-входа.md#что-делаем)
- Риски и пробелы test-ов: Machine со старым worfy не присылает `kept`: там Test останется выключен.

## 6. Что сознательно не меняли

- `src/main/integrations/`: запись входа использует готовые функции оттуда.
- Раздел сам не спрашивает сервис о непроверенном token-е: это делает человек кнопкой Test.

## 7. Как проверено

- `integrations-screen` и `integrations-section` — exit 0, с `--repeats 9` тоже exit 0. Все test-ы Integrations — exit 0.
- 20 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему вход не записывается, если за время запроса ввели другой token?
Ответ: сервис ответил о прежнем token-е, а о новом ничего не известно.
Строки: `src/main/ipc/integrations.ts:387-387`

### 2. Человек нажал Sign out при открытом окне входа и закрыл окно. Что в строке?
Ответ: «Sign-in needed»: строка уже не «checking», поэтому прежний ответ не возвращается.
Строки: `src/renderer/integrations/IntegrationsSection.tsx:290-294`

### 3. Почему после `integrations.tools` проверяется статус, а не только то, что список пришёл?
Ответ: при отказе во входе proxy отдаёт последний известный список; он не доказывает, что token работает.
Строки: `src/main/ipc/integrations.ts:582-584`
