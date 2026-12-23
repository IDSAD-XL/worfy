# Code story — worfy-polish 334: Имя Integration-а совпало с сервером самого Claude Code: разрешение ведёт к другому аккаунту

Kind: pr · Epic: worfy-polish · Ticket: 334 · PR: - · Language: ru

## 1. Что было не так

О серверах Claude Code worfy узнавала из inventory, а он запускается после старта первой Session. Integration получал имя `jira`, человек
нажимал «Always allow», и после Restart `mcp__jira__…` уже вёл к серверу Claude Code — без вопроса.

- Требование: [Что происходит](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-происходит)

## 2. Имена серверов Claude Code — из его файлов

Code: `src/main/vendors/claude/project-mcp.ts:183-207` · key lines: 189, 198, 205

```ts
export async function configuredServerNames(folder: string, env: Env, { limitMs = CONFIGURED_NAMES_MS, textOf = regularFile }: { limitMs?: number; textOf?: (file: string) => Promise<string> } = {}): Promise<string[]> {
  const path = process.platform === 'win32' ? win32 : posix
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), limitMs)))
  const read = async (file: string): Promise<Record<string, unknown> | null> => {
    try {
      const text = await Promise.race([textOf(file), late])
      // Windows PowerShell 5 starts a UTF-8 file with a byte order mark, which JSON.parse refuses.
      const parsed: unknown = text === null ? null : JSON.parse(text.replace(/^\uFEFF/u, ''))
      return isRecord(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  const above = new Set<string>()
  for (const start of [nodeDisk.real(folder), path.resolve(folder)]) {
    for (let at = start; ; at = path.dirname(at)) {
      above.add(path.join(at, '.mcp.json'))
      if (path.dirname(at) === at) break
    }
  }
  const [claudeJson, ...shared] = await Promise.all([claudeJsonPath(env), ...above].map(read)).finally(() => clearTimeout(timer))
  const holders = [claudeJson, projectRecord(claudeJson ?? null, folder), ...shared]
  return [...new Set(holders.flatMap((holder) => (isRecord(holder?.mcpServers) ? Object.keys(holder.mcpServers) : [])))]
}
```

- Что делает: собирает имена серверов человека, записи Project-а и каждого `.mcp.json` от папки вверх, по обоим путям папки. Все файлы вместе ждёт не дольше двух секунд, BOM убирает.
- Почему здесь: Ticket просит узнать имена до первой Session, если это дёшево; файлы `.claude.json` этот модуль уже читал.
- Без него: первая Session снова дала бы Integration-у чужое имя.
- Требование: [Что делаем](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-делаем)
- Риски и пробелы test-ов: файлы Claude Code на настоящей машине не проверены; чего нет в файлах или что не ответило за две секунды, по-прежнему знает только inventory.

## 3. Старт Session складывает оба источника

Code: `src/main/vendors/claude/query.ts:136-143` · key lines: 141, 142

```ts
  const resolve = async ({ cwd, unattended }: { cwd: string; unattended: boolean }): Promise<readonly SessionIntegration[]> => {
    const dir = deps.dataDirOf(cwd)
    if (dir === null) return []
    const entries = readIntegrationsOn({ dataDir: dir, machine: deps.store, vendor: 'claude' })
    if (entries.length === 0) return []
    const configured = await configuredServerNames(cwd, (await agentEnv()).env)
    return sessionIntegrations({ entries, store: deps.store, proxy: deps.proxy, unattended, taken: [...deps.taken(cwd), ...configured] })
  }
```

- Что делает: читает файлы при каждом старте и добавляет их имена к последнему ответу inventory.
- Почему здесь: здесь имена передаются в `sessionIntegrations`; Ticket просит, чтобы имя не менялось вовсе.
- Без него: сервер, добавленный перед Restart-ом, стал бы известен только через Session.
- Требование: [Что делаем](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-делаем)
- Риски и пробелы test-ов: строки chip-а берут имена только из inventory; на разрешения это не влияет.

## 4. Чей сервер стоит за именем tool-а

Code: `src/main/vendors/claude/session.ts:247-252` · key lines: 250

```ts
function askServer(toolName: string, integrations: IntegrationServers): AskServer | undefined {
  if (!toolName.startsWith('mcp__')) return undefined
  const name = toolName.split('__', 2)[1] ?? ''
  const own = integrations.get(name)
  return own === undefined ? { name, integration: null, title: 'a server of Claude Code' } : { name, integration: own.id ?? own.label, title: `the Integration "${own.label}"` }
}
```

- Что делает: по Integration-ам этого процесса говорит, ведёт имя к Integration-у или к серверу Claude Code.
- Почему здесь: `src/main/vendors/claude/session.ts` назван в «Где в коде».
- Без него: gate знал бы только имя, а оно одно и то же у двух аккаунтов.
- Требование: [Что делаем](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-делаем)
- Риски и пробелы test-ов: если Claude Code посреди Session сам отдаст имя своему серверу, worfy этого не увидит; не проверено.

## 5. Ответ годится только для того же сервера

Code: `src/main/agent/permissions.ts:131-136` · key lines: 132, 136

```ts
    const remembered = parked || productWrite || key === null ? undefined : this.remembered.get(key)
    const moved = remembered !== undefined && remembered.server?.integration !== request.server?.integration
    if (remembered !== undefined && !moved) return Promise.resolve(remembered.optionId)
    const { signal } = request
    if (signal.aborted) return Promise.resolve(null)
    if (moved) this.forgetServer(remembered.server, request.server)
```

- Что делает: запомненный ответ отвечает на запрос, только если за именем тот же сервер.
- Почему здесь: ответы «Always allow» хранит этот класс.
- Без него: вызов к чужому аккаунту прошёл бы молча.
- Требование: [Что делаем](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-делаем)
- Риски и пробелы test-ов: правило `mcp__jira__*` в settings.json человека применяет сам Claude Code, сюда такой вызов не приходит. Два сервера самого Claude Code под одним именем не различаются: предел назван в docs.

## 6. Имя забыто целиком, человеку одна строка

Code: `src/main/agent/permissions.ts:259-265` · key lines: 262, 264

```ts
  private forgetServer(before: AskServer | undefined, now: AskServer | undefined): void {
    if (before === undefined || now === undefined) return
    for (const [key, { server }] of [...this.remembered]) {
      if (server?.name === now.name && server.integration !== now.integration) this.remembered.delete(key)
    }
    this.emit({ type: 'notice', kind: 'notification', text: asksAgain(now, before) })
  }
```

- Что делает: удаляет ответы прежнего сервера под этим именем и пишет в чат, куда имя ведёт теперь.
- Почему здесь: Ticket: Session забывает «Always allow» для этого имени, человек видит одну строку.
- Без него: worfy спрашивала бы снова без объяснения.
- Требование: [Что делаем](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-делаем)
- Риски и пробелы test-ов: строка приходит с первым таким вызовом, а не сразу после Restart.

## 7. «Jira 2» рядом с одной «Jira»

Code: `src/main/integrations/server-name.ts:62-76` · key lines: 67, 75

```ts
function namesInOrder(slugs: readonly string[]): string[] {
  const owners = new Map<string, number>()
  for (const slug of slugs) owners.set(slug, (owners.get(slug) ?? 0) + 1)
  const numbered = new Set<string>()
  for (const [slug, count] of owners) {
    let left = count
    for (let n = 2; left > 0; n++) {
      const suffix = `-${n}`
      const name = `${cut(slug, SERVER_NAME_MAX - suffix.length)}${suffix}`
      numbered.add(name)
      if (!owners.has(name)) left--
    }
  }
  return [...[...owners].flatMap(([slug, count]) => (count > 1 || slug.startsWith(WORFY_PREFIX) ? [slug] : [])), ...numbered]
}
```

- Что делает: считает, что у каждого slug-а мог быть и номер: рядом с `jira` самого Claude Code «Jira» была `jira-2`.
- Почему здесь: `src/main/integrations/server-name.ts` назван в «Где в коде».
- Без него: «Jira 2» получила бы имя, которое раньше вело к «Jira».
- Требование: [Что делаем](../issues/334-имя-integration-а-совпало-с-сервером-claude-code.md#что-делаем)
- Риски и пробелы test-ов: у Claude Code были сразу `jira` и `jira-2` — случай не покрыт и назван в docs.

## 8. Что сознательно не меняли

- Ответ inventory по-прежнему не пишется на диск: файлы Claude Code дают имена и раньше, и свежее.
- Turn off for this Session хранит имена: после смены имени Integration вернётся включённым.

## 9. Как проверено

- `integrations-claude-session.test.ts` с настоящим Restart-ом Session на stub-ах: на прежнем коде красный, exit 1; на новом exit 0, с `--repeats 9` тоже.
- 20 mutant-ов, все красные. `pnpm typecheck`, `pnpm lint` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Зачем gate помнит сервер, если имена теперь известны до старта?
Ответ: сервер могут добавить в Claude Code или убрать оттуда между двумя стартами, и имя перейдёт. Тогда прежний ответ не должен подойти.
Строки: `src/main/agent/permissions.ts:131-136`

### 2. Почему «Jira 2» теряет `jira-2`, хотя «Jira» в списке одна?
Ответ: список не говорит, был ли у Claude Code свой `jira`. Где он был, «Jira» звалась `jira-2`, и старое правило вело бы к другому аккаунту.
Строки: `src/main/integrations/server-name.ts:62-76`
