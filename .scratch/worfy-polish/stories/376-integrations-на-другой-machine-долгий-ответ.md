# Code story — worfy-polish 376: Integrations на другой Machine: долгий вход и долгий ответ не показаны как отказ

Kind: pr · Epic: worfy-polish · Ticket: 376 · PR: - · Language: ru

## 1. Что было не так

Связь с другой Machine ждёт ответа 30 секунд, а человек входит минутами. Строка показывала отказ, хотя вход шёл; долгий список tools показывала как ответ сервиса, хотя не ответила связь.

- Требование: [Что происходит](../issues/376-integrations-на-другой-machine-долгий-ответ.md#что-происходит)

## 2. Экран спрашивает о том же входе

Code: `src/renderer/integrations/sign-in.ts:102-133` · key lines: 107, 108, 115, 128

```ts
      const ask = async (entry: Entry): Promise<SignInOutcome> => {
        let asked: string = channel
        let result: IpcResult<{ signIn: IntegrationSignIn }> = channel === 'integrations.signIn' ? await call(channel, { ...input, via }) : await call(channel, input)
        // The link stopped waiting and the sign-in goes on there: the same one again, as long as the screen shows it.
        // Ended for the other way on another screen: that one, as long as this screen did not ask for the end itself.
        while (!result.ok && alive.current && entries.current.get(id) === entry) {
          const replaced = !entry.ending && result.error.includes(SIGN_IN_REPLACED)
          if (!replaced && !LINK_NO_ANSWER.test(result.error)) break
          if (replaced) {
            entry.via = entry.via === 'browser' ? 'window' : 'browser'
            const now = entry.via
            setRunning((was) => ({ ...was, [id]: now }))
          }
          const again = await call('integrations.signInFollow', input)
          // A build before ticket 376 has no such channel: what the link said stays the answer.
          if (!again.ok && !LINK_LOST_ANSWER.test(again.error) && !again.error.startsWith(handlerFailure('integrations.signInFollow', ''))) break
          asked = 'integrations.signInFollow'
          result = again
        }
        // Another way took its place: that one's end is the answer.
        const now = entries.current.get(id)
        if (now !== undefined && now !== entry) return now.outcome
        entries.current.delete(id)
        setRunning((was) => Object.fromEntries(Object.entries(was).filter(([key]) => key !== id)))
        const lost = !result.ok && LINK_LOST_ANSWER.test(result.error)
        // Nobody asks after it any more, so a lost answer says nothing about the sign-in: it may go on there.
        const reason = result.ok || entry.ending || (lost && !alive.current) ? null : signInReason(asked, result.error)
        setProblem(id, reason === null ? null : { via: entry.via, reason, lost })
        if (result.ok) return { state: 'signed-in', signIn: result.value.signIn }
        if (reason === null) return { state: 'cancelled' }
        return { state: 'failed', reason }
      }
```

- Что делает: когда связь не дождалась, спрашивает `integrations.signInFollow`, пока экран открыт, и показывает конец того же входа. За входом, который другой экран начал заново другим путём, следит так же.
- Почему здесь: строка и chip названы в «Где в коде»; общий файл нужен, потому что вход из них один и тот же.
- Без него: строка писала бы «did not answer in time» и снова давала Sign in, хотя вход на той Machine продолжается, а закрытый экран показывал бы toast с отказом.
- Требование: [Что делаем](../issues/376-integrations-на-другой-machine-долгий-ответ.md#что-делаем)
- Риски и пробелы test-ов: сборка без `signInFollow` на другой Machine получает прежний текст с пояснением, что вход там может идти; проверено на ответе-заглушке, не на старой сборке.

## 3. Main отвечает, чем кончился вход

Code: `src/main/integrations/auth/oauth.ts:922-927` · key lines: 924, 925, 926

```ts
  async follow(id: string): Promise<IntegrationSignIn> {
    const integration = this.integration(id)
    const outcome = this.ended.get(id)
    if (outcome === undefined) throw new Error(`${integration.label}: no sign-in is open.`)
    return outcome
  }
```

- Что делает: отдаёт итог идущего или последнего входа и никогда не начинает новый.
- Почему здесь: `src/main/integrations/auth/oauth.ts` назван в «Где в коде»; поведение канала записано в Amendment к ADR-0111.
- Без него: если вход кончился между двумя вопросами, экран не узнал бы причину отказа или начал бы второй вход.
- Требование: [Что делаем](../issues/376-integrations-на-другой-machine-долгий-ответ.md#что-делаем)
- Риски и пробелы test-ов: итог живёт до следующего входа, Sign out или выхода из worfy.

## 4. Долгий список tools

Code: `src/renderer/integrations/IntegrationsSection.tsx:272-278` · key lines: 274, 275, 278

```tsx
      let result = await call('integrations.tools', { projectId: project.id, id })
      // The link stopped waiting before the check did: asked again, it joins the one under way there (IntegrationProxy.serviceToolsOf).
      while (!result.ok && LINK_NO_ANSWER.test(result.error) && shown.current && tests.current.get(id) === number && Date.now() - asked < TOOLS_CHECK_MS) result = await call('integrations.tools', { projectId: project.id, id })
      if (tests.current.get(id) !== number) return
      const answer: ToolsAnswer = result.ok
        ? { state: 'known', ...result.value }
        : { state: 'known', status: { state: 'error', message: integrationReason('integrations.tools', result.error) }, tools: null, hidden: [], unanswered: true }
```

- Что делает: повторяет вопрос, пока не вышел срок самой проверки (`TOOLS_CHECK_MS`), а потерянный ответ помечает `unanswered`. Более ранний ответ не заменяет более поздний.
- Почему здесь: `src/renderer/integrations/IntegrationsSection.tsx` назван в «Где в коде».
- Без него: строка говорила бы «<host> answered: …», хотя сервис ничего не отвечал.
- Требование: [Что делаем](../issues/376-integrations-на-другой-machine-долгий-ответ.md#что-делаем)
- Риски и пробелы test-ов: срок проверен на подставных часах.

## 5. Повторный вопрос не начинает список заново

Code: `src/main/integrations/proxy.ts:276-288` · key lines: 279, 282, 284

```ts
  serviceToolsOf(id: string): Promise<ServiceTool[]> {
    const fingerprint = this.fingerprint(id)
    const known = this.checks.get(id)
    if (known?.fingerprint === fingerprint) return known.tools
    const tools = this.serviceTools(id, this.store.get(id)?.label ?? id)
    const check = { fingerprint, tools }
    this.checks.set(id, check)
    const over = (): void => {
      if (this.checks.get(id) === check) this.checks.delete(id)
    }
    tools.then(over, over)
    return tools
  }
```

- Что делает: пока список с тем же входом читается, отдаёт его же.
- Почему здесь: файл в «Где в коде» не назван; список tools сервиса читает этот метод, и повтор приходит в него.
- Без него: каждые 30 секунд сервис получал бы ещё один запрос, и ни один не был бы дочитан экраном.
- Требование: [Что делаем](../issues/376-integrations-на-другой-machine-долгий-ответ.md#что-делаем)
- Риски и пробелы test-ов: после нового входа отпечаток другой, и список читается заново.

## 6. Machine вернулась

Code: `src/renderer/integrations/IntegrationsSection.tsx:205-221` · key lines: 215, 218

```tsx
function RereadOnReturn({ machine, onReturn }: { machine: string; onReturn: () => void }) {
  const now = useLinked()?.machines.find((each) => each.id === machine)
  const known = useRef<{ online: boolean; epoch: number } | null>(null)
  const latest = useRef(onReturn)
  useEffect(() => {
    latest.current = onReturn
  })
  const online = now?.online
  const epoch = now?.epoch
  useEffect(() => {
    if (online === undefined || epoch === undefined) return
    const was = known.current
    known.current = { online, epoch }
    if (was !== null && online && (!was.online || was.epoch !== epoch)) latest.current()
  }, [online, epoch])
  return null
}
```

- Что делает: перечитывает раздел, когда Machine снова online или связь поднята заново.
- Почему здесь: `IntegrationsSection.tsx` назван в «Где в коде».
- Без него: строка держала бы старый статус, пока раздел не откроют заново.
- Требование: [Что делаем](../issues/376-integrations-на-другой-machine-долгий-ответ.md#что-делаем)
- Риски и пробелы test-ов: обрыв проверен на двух настоящих концах связи в одном процессе, не на двух компьютерах.

## 7. Что сознательно не меняли

- Срок ответа связи, 30 секунд.

## 8. Как проверено

- `test/contract/integrations-over-link.test.tsx`: настоящая связь с коротким сроком, stub-сервис, раздел и chip. С `--repeats 9` — exit 0. `pnpm lint` и `pnpm typecheck` — exit 0. 72 mutant на оба ticket-а (364 и 376), все красные.
- Полный run и e2e делает CI; gate fast не запускался.

## Проверить себя

### 1. Вход на другой Machine кончился отказом ровно между двумя вопросами экрана. Что увидит человек?
Ответ: причину отказа: main хранит итог последнего входа и отдаёт его, не начиная нового.
Строки: `src/main/integrations/auth/oauth.ts:922-927`

### 2. Экран закрыли, пока вход идёт. Что остановится?
Ответ: только вопросы экрана; сам вход идёт на той Machine дальше.
Строки: `src/renderer/integrations/sign-in.ts:102-133`
