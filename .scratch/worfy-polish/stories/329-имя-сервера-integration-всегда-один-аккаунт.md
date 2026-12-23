# Code story — worfy-polish 329: Имя сервера Integration в одном разговоре всегда ведёт в один аккаунт

Kind: pr · Epic: worfy-polish · Ticket: 329 · PR: - · Language: ru

## 1. Что было не так

Имя сервера раздавалось по порядку включённых Integration-ов Project-а: `jira`, потом `jira-2`. Выключили первый, сделали Restart — и
`mcp__jira__…` вёл уже ко второму аккаунту, вместе с «Always allow», которое хранится по имени tool-а.

- Требование: [Что происходит](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-происходит)

## 2. Имя даётся один раз

Code: `src/main/integrations/server-name.ts:89-106` · key lines: 94, 100

```ts
export function withServerNames<T extends { id: string; label: string; serverName?: string | undefined }>(
  integrations: readonly T[],
  retiredBefore: readonly string[] = [],
): { integrations: (T & { serverName: string })[]; retired: string[] } {
  const nameless = integrations.filter((integration) => integration.serverName === undefined)
  const retired = [...new Set([...retiredBefore, ...namesInOrder(nameless.map((integration) => serverNameSlug(integration.label)))])]
  const taken = new Set(retired)
  for (const { serverName } of integrations) if (serverName !== undefined) taken.add(serverName)
  const given = new Set<string>()
  const named = integrations.map((integration) => {
    const own = integration.serverName
    const serverName = own !== undefined && !given.has(own) ? own : freeServerName(integration.label, integration.id, taken)
    given.add(serverName)
    taken.add(serverName)
    return { ...integration, serverName }
  })
  return { integrations: named, retired }
}
```

- Что делает: у кого имя есть, тот с ним и остаётся; остальным даётся slug, а занятый или общий slug — с частью id.
- Почему здесь: Ticket просит имя, которое хранится с Integration-ом; отдельный файл нужен, потому что имена дают и `store.ts`, и `proxy.ts`.
- Без него: имя снова зависело бы от того, кто ещё включён.
- Требование: [Что делаем](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-делаем)
- Риски и пробелы test-ов: два одинаковых имени в файле возможны только после ручной правки; второй тогда получает другое.

## 3. Общий slug прежнего списка не достаётся никому

Code: `src/main/integrations/server-name.ts:61-81` · key lines: 66, 76

```ts
function namesInOrder(slugs: readonly string[]): string[] {
  const owners = new Map<string, number>()
  for (const slug of slugs) owners.set(slug, (owners.get(slug) ?? 0) + 1)
  const numbered = new Set<string>()
  /** How many owners of `slug` may have had a number at once. */
  const withNumber = (slug: string, count: number): number => (numbered.has(slug) || slug.startsWith(WORFY_PREFIX) ? count : count - 1)
  let before: number
  do {
    before = numbered.size
    for (const [slug, count] of owners) {
      let left = withNumber(slug, count)
      for (let n = 2; left > 0; n++) {
        const suffix = `-${n}`
        const name = `${cut(slug, SERVER_NAME_MAX - suffix.length)}${suffix}`
        numbered.add(name)
        if (!owners.has(name)) left--
      }
    }
  } while (numbered.size > before)
  return [...[...owners].flatMap(([slug, count]) => (withNumber(slug, count) > 0 ? [slug] : [])), ...numbered]
}
```

- Что делает: собирает имена, которые раньше могли вести то к одному аккаунту, то к другому: общий slug и его номера.
- Почему здесь: имя шло по порядку включённых в Project-е, и по списку Machine не узнать, чьим был `jira`.
- Без него: правило для `mcp__jira__*`, данное Б, досталось бы А, если А раньше в списке.
- Требование: [Что делаем](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-делаем)
- Риски и пробелы test-ов: разрешение worfy спросит ещё раз. Единственный владелец, которому номер дал сервер Claude Code (`linear-2`), здесь не виден.

## 4. Store хранит имена и записывает их при первом чтении

Code: `src/main/integrations/store.ts:115-127` · key lines: 117, 121

```ts
  private read(): MachineList {
    const file = readJsonFile(this.file, integrationsFileSchema)
    const { integrations, retired } = withServerNames(file?.integrations ?? [], file?.retiredNames)
    const unknown = file?.earlierNamesUnknown === true
    if (integrations.some((each, index) => each.serverName !== file?.integrations[index]?.serverName)) {
      try {
        this.write({ integrations, retired, unknown })
      } catch (error) {
        console.warn(`[integrations] the server names could not be kept: ${error instanceof Error ? error.name : 'an error'}`)
      }
    }
    return { integrations, retired, unknown }
  }
```

- Что делает: читает список, даёт имена тем, у кого их нет, и сразу записывает.
- Почему здесь: `src/main/integrations/store.ts` назван в «Где в коде».
- Без него: после удаления соседа список без имён дал бы другое имя.
- Требование: [Что делаем](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-делаем)
- Риски и пробелы test-ов: если запись не удалась, тот же список даст те же имена при следующем чтении; отдельного test-а на это нет.

## 5. Свободное имя: не занято ни сейчас, ни раньше

Code: `src/main/integrations/store.ts:190-193` · key lines: 191, 192

```ts
  private freeName(label: string, id: string, { integrations, retired, unknown }: MachineList): string {
    const taken = new Set([...retired, ...integrations.map((each) => each.serverName)])
    return unknown || this.asideFile() !== null ? nameWithId(serverNameSlug(label), id, taken) : freeServerName(label, id, taken)
  }
```

- Что делает: занятыми считаются и имена удалённых и переименованных; если какой-то список был отложен как нечитаемый, имя всегда с частью id.
- Почему здесь: Ticket: «Имя удалённого Integration-а другому не достаётся».
- Без него: новый «Jira» после удалённого получил бы его имя и его «Always allow».
- Требование: [Что делаем](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-делаем)
- Риски и пробелы test-ов: старая сборка worfy, записав файл, `retiredNames` и `earlierNamesUnknown` сотрёт.

## 6. Сервер Claude Code с тем же именем

Code: `src/main/integrations/proxy.ts:73-86` · key lines: 79, 80

```ts
export function integrationServerNames(integrations: readonly { id: string; label: string; serverName?: string | undefined }[], taken: readonly string[]): IntegrationServerName[] {
  const claude = new Set(taken.map((name) => name.toLowerCase()))
  const { integrations: named } = withServerNames(integrations)
  const used = new Set([...claude, ...named.map((each) => each.serverName)])
  return named.map(({ id, label, serverName }) => {
    const slug = serverNameSlug(label)
    const shadows = claude.has(serverName)
    const name = shadows ? nameWithId(slug, id, used) : serverName
    used.add(name)
    if (name === slug) return { id, name, warning: null }
    const by = shadows ? 'a server of Claude Code' : slug.startsWith(WORFY_PREFIX) ? "worfy's own servers (worfy-…)" : 'another Integration of this Machine, now or before'
    return { id, name, warning: `The name ${slug} is taken by ${by}: this Integration's server is ${name}.` }
  })
}
```

- Что делает: берёт хранимые имена; только имя сервера Claude Code уступает и заменяется именем с частью id.
- Почему здесь: Ticket просит решать и это совпадение частью id, а не номером; какие серверы есть у Claude Code, известно только при старте Session.
- Без него: сервер worfy закрыл бы собой сервер человека.
- Требование: [Что делаем](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-делаем)
- Риски и пробелы test-ов: замена не хранится: в других Project-ах имя прежнее. Если inventory узнал о сервере позже, имя меняется с Restart-ом, и прежнее ведёт к серверу Claude Code: это ticket 334.

## 7. Строка «not started» решается по id

Code: `src/main/integrations/rows.ts:52-58` · key lines: 56

```ts
export function joinedIntegrationRows(facts: IntegrationRowFacts, have: ReadonlySet<string>, attended: boolean): McpServerRow[] {
  if (!attended) return []
  return facts
    .current()
    .filter((each) => !have.has(each.id))
    .map((each) => ({ name: each.name, status: 'not-started', tools: null, error: INTEGRATION_JOINED, ...integrationFields(each.label, each.id), actions: ['restart'] }))
}
```

- Что делает: показывает каждый включённый позже Integration, которого у Session нет по id.
- Почему здесь: `src/main/integrations/rows.ts` назван в «Где в коде».
- Без него: строка с Restart пропадала, если имя уже занял другой сервер.
- Требование: [Что происходит](../issues/329-имя-сервера-integration-всегда-один-аккаунт.md#что-происходит)
- Риски и пробелы test-ов: два вызывающих файла Vendor-ов изменены по одной строке.

## 8. Что сознательно не меняли

- Turn off for this Session по-прежнему хранит имена: после Rename и Restart сервер вернётся. Файл принадлежит 332.
- Предупреждение об имени по-прежнему считается, но нигде не показано: это было так и раньше.
- Одинаковое имя с сервером `config.toml` в Codex: сервер человека заменён в этой Session, и строка об этом говорит.

## 9. Как проверено

- `integration-server-name.test.ts`, `integrations-store.test.ts`, `integrations-claude-session.test.ts`: на прежнем коде красные, exit 1; на новом exit 0, с `--repeats 9` тоже.
- 20 mutant-ов, все красные: хранимое имя не читается, имя удалённого или переименованного отдаётся снова, общий slug у первого, номера не уходят, отложенный список забыт.
- `pnpm typecheck`, `pnpm lint` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему имя удалённого Integration-а нельзя отдать новому с той же меткой?
Ответ: разговор и «Always allow» помнят аккаунт по имени tool-а. Новый Integration получил бы разрешения и доверие прежнего.
Строки: `src/main/integrations/store.ts:190-193`

### 2. Почему имя, данное из-за сервера Claude Code, не хранится?
Ответ: оно верно только там, где эти серверы встретились. Сохранённое поменяло бы имя и в Project-ах, где совпадения нет.
Строки: `src/main/integrations/proxy.ts:73-86`
