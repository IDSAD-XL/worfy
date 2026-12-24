# Code story — worfy-polish 366: Assistant: проверка Slack и Jira ждёт, пока появится connector, и называет причину отказа

Kind: pr · Epic: worfy-polish · Ticket: 366 · PR: - · Language: ru

## 1. Что было не так

Claude Code отвечает на первый `mcpServerStatus()` пустым списком, а connector появляется примерно через 1,5 с. Проверка ждала только статус
`pending`, поэтому пустой список считала готовым и отказывала всегда. Любая другая ошибка стояла в Settings одной строкой про console, которой
у установленной копии никто не видит.

- Требование: [Что происходит](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-происходит)

## 2. Смотреть снова, пока ответ ещё может измениться

Code: `src/main/vendors/claude/connector-check.ts:233-241` · key lines: 236

```ts
async function settled<T extends { early: boolean }>(look: () => Promise<T>, timing: ConnectorTiming): Promise<T> {
  const until = Date.now() + timing.settleMs
  let found = await look()
  while (found.early && Date.now() < until) {
    await delay(timing.pollMs)
    found = await look()
  }
  return found
}
```

- Что делает: повторяет взгляд, пока он помечен `early`, но не дольше срока. Первый взгляд есть всегда.
- Почему здесь: файл назван в ticket-е; тот же срок и тот же шаг опроса были у прежнего ожидания.
- Без него: решает первый ответ, а он пуст.
- Требование: [Что делаем](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-делаем)
- Риски и пробелы test-ов: ответ, который не приходит совсем, этот срок не прерывает; такую проверку заканчивает общий предел в 10 минут.

## 3. Серверы: что ждёт, а что отказ сразу

Code: `src/main/vendors/claude/connector-check.ts:312-325` · key lines: 319, 321

```ts
function serversLook(spec: ConnectorCallSpec, status: unknown): CallLook | null {
  const { name } = spec.connector
  const servers = Array.isArray(status) ? status.filter(isRecord) : []
  const own = servers.find((server) => server.name === name)
  const others = servers.filter((server) => server !== own && server.status !== 'disabled' && server.status !== 'failed').map((server) => statusText(server.status))
  if (others.length > 0) {
    const reason = `Claude Code started ${others.length === 1 ? 'another server' : `${others.length} other servers`} (${[...new Set(others)].join(', ')}) next to ${name}`
    return { reason, early: others.every((each) => each === 'pending') }
  }
  if (own === undefined) return { reason: `Claude Code did not start ${name}`, early: true }
  if (own.status !== 'connected') return { reason: `${name} is ${statusText(own.status)}`, early: own.status === 'pending' }
  return null
}

```

- Что делает: ждёт свой connector, пока его нет или он `pending`; чужой сервер, который подключён, ждёт входа или в неизвестном статусе, — отказ сразу.
- Почему здесь: ticket велит слать сообщение, только когда connector один; чужой `pending` ещё может стать `disabled`.
- Без него: либо отказ на пустом списке, либо сообщение рядом с чужим сервером.
- Требование: [Что делаем](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-делаем)
- Риски и пробелы test-ов: сервер, который появился после отправки сообщения, не виден; его tools закрывают `dontAsk` и `canUseTool`.

## 4. Tools приходят позже статуса

Code: `src/main/vendors/claude/connector-check.ts:350-352` · key lines: 350, 351

```ts
  if (held.size === 0) return { reason: `the context holds no read tool of ${name}`, early: true }
  return { tokens, early: held.size < allowed.size }
}
```

- Что делает: без единого read tool вызов не идёт; пока пришли не все, взгляд ещё ранний.
- Почему здесь: ticket говорит, что tools могут появиться позже статуса. Чужой tool отсеян выше, в той же функции.
- Без него: модель получила бы платный вызов без tools.
- Требование: [Что делаем](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-делаем)
- Риски и пробелы test-ов: если один tool не приходит никогда, вызов идёт с остальными, но каждый раз ждёт весь срок.

## 5. Список connector-ов

Code: `src/main/vendors/claude/connector-check.ts:256-259` · key lines: 257

```ts
function listIsEarly(answer: unknown, connectors: readonly Connector[]): boolean {
  if (connectors.length === 0 || connectors.some((each) => each.status === 'connected' && each.tools.length === 0)) return true
  return Array.isArray(answer) && answer.some((each) => isRecord(each) && each.status === 'pending')
}
```

- Что делает: не считает готовым список без claude.ai connector-ов, даже если в нём уже есть свои серверы человека.
- Почему здесь: ticket просит, чтобы `listConnectors` не принимал пустой первый ответ.
- Без него: проверка говорит, что connector-а нет, хотя он подключён.
- Требование: [Что делаем](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-делаем)
- Риски и пробелы test-ов: у человека совсем без connector-ов ответ приходит через 10 секунд.

## 6. Ошибка называет шаг и код

Code: `src/main/assistant/sources/connector-check.ts:101-102` · key lines: 102

```ts
  /** Fails the run on `error`, thrown at `stage`: the error's text goes into the message alone, which only the console gets. */
  const failAt = (stage: string, error: unknown): never => fail(`${stage} failed (${errorKind(error)})`, `: ${error instanceof Error ? error.message : String(error)}`)
```

- Что делает: в причину идут шаг и код, текст ошибки — только в сообщение для console.
- Почему здесь: файл назван в ticket-е; причину для Settings отсюда уже давал `CheckFailure`.
- Без него: Settings показали бы строку без шага.
- Требование: [Что делаем](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-делаем)
- Риски и пробелы test-ов: ошибка до модели вне четырёх шагов даёт общую строку с одним кодом.

## 7. Код, а не текст

Code: `src/main/assistant/schedule/error-kind.ts:11-17` · key lines: 14, 15

```ts
export function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error'
  const read = error as unknown as Record<string, unknown>
  if (Number.isInteger(read.exitCode)) return `exit code ${String(read.exitCode)}`
  const word = FIELDS.map((field) => read[field]).find((value) => typeof value === 'string' && WORD.test(value))
  return typeof word === 'string' ? word : 'unknown error'
}
```

- Что делает: берёт код выхода или первое поле, похожее на одно слово; строка с пробелом, точкой или `@` не проходит.
- Почему здесь: ticket запрещает в причине чужие слова, адреса и имена других connector-ов.
- Без него: в Settings попало бы всё, что ошибка несёт в этих полях.
- Требование: [Что делаем](../issues/366-assistant-проверка-источника-ждёт-connector.md#что-делаем)
- Риски и пробелы test-ов: поля ошибок SDK прочитаны в его версии 0.3.354; переименуют их — останется имя ошибки.

## 8. Что сознательно не меняли

Options вызова, `dontAsk`, `canUseTool`, запрет других connector-ов по имени и предел в 20 000 token-ов прежние. Срок ожидания тот же, 10 секунд.

## 9. Как проверено

`node scripts/vitest-electron.mjs` по изменённым test-ам с `--repeats 9` — exit 0; `pnpm lint` и `pnpm typecheck` — exit 0; 22 mutant-а красные.
Настоящий Claude Code не запускался: порядок событий взят из измерения в ticket-е и идёт на поддельных часах.

## Проверить себя

### 1. Почему чужой сервер в `pending` ждут, а в `needs-auth` — отказ сразу?
Ответ: `pending` ещё может стать `disabled` или `failed`, то есть выключенным. Любой другой статус значит, что сервер уже запущен рядом, и ждать нечего.
Строки: `src/main/vendors/claude/connector-check.ts:312-325`

### 2. В списке уже есть свои серверы человека, все `connected`. Почему список ещё не готов?
Ответ: claude.ai connectors приходят отдельно и позже. Без них ответ «connector-а нет» был бы неверным.
Строки: `src/main/vendors/claude/connector-check.ts:256-259`

### 3. Почему из ошибки берётся код, а не её текст?
Ответ: текст может нести адрес, чужие слова или имя другого connector-а, а причину показывают в Settings и хранят на диске.
Строки: `src/main/assistant/schedule/error-kind.ts:11-17`
