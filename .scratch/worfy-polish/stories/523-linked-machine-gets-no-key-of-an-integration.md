# Code story — worfy-polish 523: Linked machine не получает ключ из адреса Integration, а соединение переживает отказ записи

Kind: pr · Epic: worfy-polish · Ticket: 523 · PR: - · Language: ru

## 1. Что было не так

Linked machine с уровнем Read only читала запись Integration целиком. У своего сервера ключ часто стоит в адресе (`?api_key=…`) или в аргументах команды, и он уходил вместе с записью. Рядом нашлись ошибки той же связи: отказ записи `link/linked.json` оставлял соединение «online» без обработчиков, повторное связывание портило прежнюю связь, а несколько текстов шли без Masking.

- Требование: [Что получает человек](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-получает-человек)

## 2. Что остаётся от записи для Linked machine

Code: `src/main/integrations/private-parts.ts:16-27` · key lines: 18, 23, 24

```ts
export function integrationForLinked(integration: Integration): Integration {
  const { transport } = integration
  if (transport.kind === 'http') return { ...integration, transport: { ...transport, url: new URL(transport.url).origin } }
  return {
    ...integration,
    transport: {
      ...transport,
      args: transport.args.length === 0 ? [] : [HIDDEN],
      env: Object.fromEntries(Object.keys(transport.env).map((name) => [name, HIDDEN])),
    },
  }
}
```

- Что делает: от адреса оставляет схему, host и порт; аргументы и значения переменных заменяет на `‹hidden›`. Поля и их типы прежние.
- Почему здесь: ticket требует одного помощника для всех каналов, которые возвращают запись. Через него идут `integrations.list`, `rename`, `setOnIn` и `setAccounts`.
- Без него: ключ из адреса, аргумента или `env` приходит на другой компьютер, даже с Read only.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: окно другой Machine не видит путь адреса и аргументы, ни одно действие там их не требует. Test проходит по схемам всех каналов; новый канал с записью сделает его красным.

## 3. Какие части считаются ключом в тексте ошибки

Code: `src/main/integrations/private-parts.ts:127-137` · key lines: 130, 133, 136

```ts
export function keysOf(transport: IntegrationTransport): string[] {
  const keys =
    transport.kind === 'http'
      ? keysOfAddress(new URL(transport.url))
      : [
          // `--token <value>`: the option before names the argument, unless it has its value: `--token=<value>`.
          ...transport.args.flatMap((arg, at) => keysIn(arg, !arg.startsWith('-') && /^-[^=]*$/u.test(transport.args[at - 1] ?? '') ? transport.args[at - 1]! : '')),
          ...Object.entries(transport.env).flatMap(([name, value]) => keysIn(value, name)),
        ]
  return [...new Set(keys)].sort((a, b) => b.length - a.length)
}
```

- Что делает: собирает части адреса, аргументов и `env`, похожие на ключ; длинные идут первыми, чтобы вложенный ключ не остался хвостом. Список идёт в `scrubServiceText` рядом с хранимыми секретами.
- Почему здесь: ticket просит проверить ключ в тексте ошибки. Текст чистится у источника: в proxy, в проверке токена и в OAuth.
- Без него: сервис повторяет путь или аргумент в ответе 4xx, и ключ виден в строке Integration, в Health check и у агента.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: аргумент из одних букв без имени вроде `--token` перед ним ключом не считается; об этом говорит комментарий `shortcut:`.

## 4. Ключ, который похож на пару

Code: `src/main/integrations/private-parts.ts:87-101` · key lines: 92, 96, 100

```ts
function keysIn(value: string, name: string, depth = 0): string[] {
  const bare = value.trim().replace(/^["']|["']$/gu, '')
  if (depth < DEPTH && /^[a-z][a-z0-9+.-]*:\/\//iu.test(bare) && URL.canParse(bare)) return keysOfAddress(new URL(bare), depth + 1)
  // The value of a name that says so, and under any name what stands after `Bearer`.
  const signIn = /^(?:bearer|basic|token|apikey)\s+(\S+)$/iu.exec(bare)
  const named = [...(KEY_NAME.test(name) ? [bare] : []), ...(signIn === null ? [] : [signIn[1]!])].filter(namedKey)
  const leaves = depth < DEPTH ? leavesOf(bare, name) : null
  if (leaves !== null) return [...named, ...leaves.flatMap(([under, each]) => keysIn(each, under, depth + 1))]
  const at = bare.search(/[=:]/u)
  const pair = depth < DEPTH && at > 0 && NAME.test(bare.slice(0, at))
  const found = [...named, ...(pair ? keysIn(bare.slice(at + 1), bare.slice(0, at), depth + 1) : [])]
  if (found.length > 0) return found
  // `<key>==` reads as a pair too. A pair of anything else is an ordinary option: `--transport=http2`.
  return !pair || (bare[at] === '=' && PADDING.test(bare.slice(at))) ? bare.split(':').filter(looksLikeKey) : []
}
```

- Что делает: значение под именем вроде `token` прячет целиком и заглядывает внутрь пар `имя=значение` и `имя: значение`. Значение в JSON разбирает по именам внутри него. Ключ base64 с `==` на конце тоже выглядит парой; его берут целиком, потому что после имени одни `=`.
- Почему здесь: ticket просит проверить ключ в тексте ошибки; случай с `==` нашёл review PR-а.
- Без него: ключ, который кончается на `==`, читается как имя с пустым значением и остаётся в тексте ошибки.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: пара без «ключевого» имени и с обычным значением, например `--transport=http2`, целиком не прячется. Слово короче шести букв ключом не считается, даже если это слабый пароль. Ключ, закодированный в адресе, прячут в обеих формах функции рядом, `inForms` и `keysOfAddress`.

## 5. Адрес при отказе записи

Code: `src/main/link/store.ts:97-112` · key lines: 103, 108, 110

```ts
  touch(id: string, change: Partial<Pick<LinkedMachineRecord, 'address' | 'port' | 'name' | 'localName' | 'tailnetName'>>): void {
    const current = this.machines.find((machine) => machine.id === id)
    if (current === undefined) return
    const next = { ...current, ...namesOf(current.address), ...change }
    Object.assign(next, namesOf(next.address))
    const keys = ['address', 'port', 'name', 'localName', 'tailnetName'] as const
    if (!this.unwritten && keys.every((key) => next[key] === current[key])) return
    const machines = this.machines.map((machine) => (machine.id === id ? next : machine))
    try {
      this.save(machines)
    } catch (error) {
      this.machines = machines
      this.unwritten = true
      this.warn(`[link] where Machine ${id} (${next.name}) was last seen could not be saved; it is kept in memory and written at the next connection: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
```

- Что делает: запоминает адрес в памяти, пишет причину в journal и помечает список как несохранённый. Следующий вызов запишет его, даже если нового в нём ничего нет.
- Почему здесь: ticket называет ошибку `touch`. Метод вызывают приём соединения, вызов по имени, Bonjour и `hello`, поэтому правило стоит в самом методе.
- Без него: исключение прерывает приём соединения до `attach`: Machine видна «online», но на вызовы никто не отвечает.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: если до выхода из worfy ни одна запись не удалась, новый адрес теряется. Настоящий антивирус на Windows не проверялся: отказ в test-е — папка на месте файла.

## 6. Повторное связывание: всё или ничего

Code: `src/main/link/service.ts:1001-1032` · key lines: 1005, 1021, 1023, 1027

```ts
  private commitLink(result: PairingResult, fingerprint: string, address: string, port: number | null): LinkedMachineRecord {
    this.checkPeerId(result.peer.id, fingerprint)
    if (port === null) throw new PairingError('the other Machine did not say which port it listens on; nothing was linked')
    const key = outgoingTokenKey(result.peer.id)
    const before = this.secrets.get(key)
    this.secrets.set(key, result.outgoingToken)
    const record: LinkedMachineRecord = {
      id: result.peer.id,
      name: result.peer.name,
      address,
      port,
      fingerprint,
      incomingTokenHash: tokenHash(result.incomingToken),
      outgoingTokenKey: key,
      linkedAt: new Date((this.options.now ?? Date.now)()).toISOString(),
    }
    try {
      // A new link starts with access off (worfy-link ticket 18), also when the Machine was linked
      // before; when the old level cannot be cleared, nothing is linked.
      this.settings.setLevel(record.id, 'off')
      this.store.put(record)
    } catch (error) {
      this.takeBackToken(record.id, before)
      throw error
    }
    this.unconfirmed.delete(record.id)
    for (const connection of this.connections.get(record.id) ?? []) connection.close(CLOSE_UNLINKED, 'linked again')
    this.certificateChanged.delete(record.id)
    this.health.linkedAgain(record.id)
    this.updateReasons()
    return record
  }
```

- Что делает: сначала пишет токен, уровень доступа и запись. При отказе возвращает прежний токен. Открытые соединения закрывает только после удачной записи.
- Почему здесь: место названо в подозрении ticket-а: токен записан раньше `linked.json`.
- Без него: прежняя запись остаётся с новым токеном. Другая Machine отвечает 401, и эта сторона забывает рабочую связь.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: уровень доступа к моменту отказа может быть уже выключен, обратно он не включается. Отказ на стороне, которая вводила код, по-прежнему снимает связь на другой.

## 7. Комментарии в окне Linked machine

Code: `src/renderer/session/QuoteComments.tsx:64-68` · key lines: 66, 67

```tsx
function hasPrompt(round: PendingRound, prompts: QuoteCommentsOptions['prompts']): boolean {
  const same = withText(prompts, round.message)
  if (windowMachine() !== null) return same.length > (round.before ?? 0)
  return same.some((prompt) => prompt.at === null || prompt.at >= round.at - PROMPT_SKEW_MS)
}
```

- Что делает: в своём окне сверяет время, как прежде. В окне Linked machine считает сообщения с этим текстом: их должно стать больше, чем было при отправке (`before`).
- Почему здесь: ticket называет это сравнение времени и просит искать сообщение, которого в transcript-е не было.
- Без него: если часы другой Machine отстают больше чем на минуту, строка «Waiting to send» после перезагрузки окна не уходит никогда.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: точно такое же прежнее сообщение, показанное позже отправки, сбивает счёт на одно. В Changes view счёта нет: transcript-а там не видно.

## 8. Второй клик «Process gate queue»

Code: `src/main/actions/launch.ts:560-578` · key lines: 563, 565, 573

```ts
  async gateQueue(projectId: string): Promise<GateQueueResult> {
    if (this.autopilot?.running(projectId) === true) throw new Error(GATE_QUEUE_AUTOPILOT_HINT)
    const key = JSON.stringify([projectId, GATE_QUEUE])
    const now = this.sendingWaves.has(key) ? 'sending' : (this.waves?.underWay(projectId, GATE_QUEUE) ?? null)
    if (now !== null) throw new Error(gateQueueUnderWayHint(now, (text) => errorForLinked({ projectId }, text)))
    this.sendingWaves.add(key)
    try {
      const text = await this.gateQueueText(projectId)
      if (text.refusal !== null) throw new Error(text.refusal)
      const view = await this.deps.orchestrators.open(projectId)
      if (view.sessionId === null) throw new Error('The Orchestrator has no Session')
      let given = text.text
      const delivery = this.deps.registry.get(view.sessionId).send(text.text, [], { onText: (masked) => (given = masked) })
      this.waves?.sent(projectId, GATE_QUEUE, given, delivery, { ownTurn: true })
      return { sessionId: view.sessionId, text: text.text, delivery }
    } finally {
      this.sendingWaves.delete(key)
    }
  }
```

- Что делает: отказывает с причиной, пока прошлый текст отправляется, ждёт в очереди, работает или оставил фоновые задачи, начатые в его ходе. Использует тот же учёт, что «Run wave», под пустым именем Epic-а.
- Почему здесь: место названо в подозрении ticket-а; учёт `SentWaves` уже решал эту задачу для «Run wave».
- Без него: ответ первого клика теряется на связи, человек кликает снова, и Orchestrator получает текст дважды.
- Требование: [Что делаем](../issues/523-linked-machine-gets-no-key-of-an-integration.md#что-делаем)
- Риски и пробелы test-ов: учёт живёт в памяти: после перезапуска worfy прошлый текст не помнят, как и у «Run wave».

## 9. Что сознательно не меняли

Своё окно видит запись Integration целиком, без сокращений. Экран не менялся: он и раньше показывал только host. Это окно не прячет ключ, который прислала старая сборка с другой Machine: лечит это обновление той Machine. Русские страницы документации не тронуты.

- Требование: [Готово, когда](../issues/523-linked-machine-gets-no-key-of-an-integration.md#готово-когда)

## 10. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах затронутых модулей: exit 0, больше трёх тысяч test-ов; единственный красный (mock без `windowMachine`) исправлен и повторён.
- 66 mutant-ов в новых правилах: каждый делает test-ы красными.
- Проверка типов четырёх проектов и eslint всего репозитория: exit 0.
- Не запускались gate fast, e2e, две настоящие Machine и Windows.

- Требование: [Готово, когда](../issues/523-linked-machine-gets-no-key-of-an-integration.md#готово-когда)

## Проверить себя

1. Почему от адреса остаётся только origin, а не адрес без query?
Ответ: ключ бывает и сегментом пути, а экрану нужен только host.
Строки: `src/main/integrations/private-parts.ts:12-18`

2. Почему открытые соединения закрываются после записи, а не до неё?
Ответ: при отказе записи прежняя связь должна остаться рабочей вместе со своими соединениями.
Строки: `src/main/link/service.ts:1017-1027`

3. Зачем `touch` пишет файл, когда в адресе ничего нового?
Ответ: прошлая запись могла не удаться: память уже знает новый адрес, а файл ещё нет.
Строки: `src/main/link/store.ts:103-111`
