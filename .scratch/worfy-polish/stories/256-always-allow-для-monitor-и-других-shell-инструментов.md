# Code story — worfy-polish 256: "Always allow" для Monitor и других инструментов, которые запускают shell

Kind: pr · Epic: worfy-polish · Ticket: 256 · PR: - · Language: ru

## 1. Что было не так

Monitor запускает shell-команду, но "Always allow" помнил его по имени: ответ на `tail -f a.log` пропускал потом любой
Monitor этой Session. Кнопка WebFetch не называла host, ключ Bash не различал запуск без sandbox-а, а request, который
Claude Code запретил запоминать, gate закрывал ответом, запомненным раньше.

- Требование: [Что происходит](../issues/256-always-allow-для-monitor-и-других-shell-инструментов.md#что-происходит)

## 2. Каждому виду инструмента — свой ключ, неизвестному — никакого

Code: `src/main/vendors/claude/session.ts:231-250` · key lines: 232, 238, 245, 246, 248, 249

```ts
export function claudeAlwaysScope(toolName: string, input: Record<string, unknown>): AlwaysScope | null {
  if (toolName === 'Monitor' && input['command'] === undefined) {
    const ws = input['ws']
    if (typeof ws !== 'object' || ws === null || !onlyFields(input, MONITOR_WS_FIELDS) || !onlyFields(ws, WS_FIELDS)) return null
    return urlScope('Monitor ws', (ws as Record<string, unknown>)['url'])
  }
  const shellFields = SHELL_TOOLS.get(toolName)
  if (shellFields !== undefined) return onlyFields(input, shellFields) ? commandScope(toolName, input) : null
  const field = Object.hasOwn(FILE_TOOLS, toolName) ? FILE_TOOLS[toolName] : undefined
  if (field !== undefined) {
    const path = input[field]
    return typeof path === 'string' && path !== '' ? { key: scopeKey(toolName, path), label: 'Always allow edits of this file' } : null
  }
  if (toolName === 'WebFetch') return urlScope('WebFetch', input['url'])
  if (toolName === 'Skill') return skillScope(input)
  if (toolName === 'SendMessage') return messageScope(input)
  // The tools a remote Subagent calls run without a question here.
  if ((toolName === 'Agent' || toolName === 'Task') && input['isolation'] !== undefined && input['isolation'] !== 'worktree') return null
  return NAMED_TOOLS.has(toolName) || toolName.startsWith('mcp__') ? { key: toolName, label: 'Always allow this tool' } : null
}
```

- Что делает: по инструменту и input-у даёт ключ gate-а и подпись кнопки либо `null`. Monitor без `command` идёт по host-у
  WebSocket-а, shell-вызов — по команде и только если все его поля известны, Skill — по имени и аргументам, SendMessage —
  по адресату, MCP и инструменты из `NAMED_TOOLS` — по имени. Остальные получают `null`: неизвестный инструмент,
  ExitPlanMode, Subagent с `isolation: "remote"`.
- Почему здесь: ticket называет `claudeAlwaysScope` в «Где в коде». Список известных инструментов вместо «всё прочее по
  имени» — указание оркестратора к ticket-у: неизвестное спрашивает снова. Skill, SendMessage, ExitPlanMode и remote
  Subagent — находки review, круг 1.
- Без него: следующий инструмент Claude Code, который запускает shell, снова помнился бы по имени, как Monitor.
- Требование: [Что делаем, пункт 1](../issues/256-always-allow-для-monitor-и-других-shell-инструментов.md#что-делаем)
- Риски и пробелы test-ов: новое безобидное поле Bash в следующем SDK уберёт "Always allow" у вызовов с ним, пока его не
  впишут в `SHELL_TOOLS`. Подпись Skill называет только имя, аргументы видны в input-е на карточке. MCP-инструмент, который сам запускает shell, помнится целиком.

## 3. Ключ команды: текст, sandbox и host-ы

Code: `src/main/vendors/claude/session.ts:198-204` · key lines: 200, 202, 203

```ts
function commandScope(toolName: string, input: Record<string, unknown>): AlwaysScope | null {
  const { command, dangerouslyDisableSandbox: unsandboxed = false, allowed_domains: hosts = [] } = input
  if (typeof command !== 'string' || command === '' || typeof unsandboxed !== 'boolean') return null
  if (!Array.isArray(hosts) || !hosts.every((host) => typeof host === 'string')) return null
  const kind = `${toolName}${unsandboxed ? ' without sandbox' : ''}${hosts.length === 0 ? '' : ` hosts ${JSON.stringify(hosts)}`}`
  return { key: scopeKey(kind, command), label: unsandboxed ? 'Always allow this command without sandbox' : 'Always allow this command' }
}
```

- Что делает: до NUL ставит инструмент, флаг запуска без sandbox-а и список `allowed_domains`, после NUL — точный текст
  команды. Флаг не boolean или список не из строк — `null`. Запуск без sandbox-а виден на кнопке.
- Почему здесь: флаг в ключе — пункт 3 ticket-а. `allowed_domains` ticket не называет: взят более узкий вариант, причина
  записана в «Итог».
- Без него: "Always allow" на `npm test` пропускает и `npm test` с `dangerouslyDisableSandbox: true`.
- Требование: [Что делаем, пункт 3](../issues/256-always-allow-для-monitor-и-других-shell-инструментов.md#что-делаем)
- Риски и пробелы test-ов: карточка Bash показывает только команду, списка host-ов на ней нет. Папка shell-а в ключ не
  входит — решение ticket-а, пункт 4.

## 4. Подпись называет host, который запоминается

Code: `src/main/vendors/claude/session.ts:186-192` · key lines: 188, 190, 191

```ts
function urlScope(kind: string, url: unknown): AlwaysScope | null {
  if (typeof url !== 'string' || url === '') return null
  const host = URL.canParse(url) ? new URL(url).host : ''
  // The end of a long host says whose it is.
  if (host !== '') return { key: scopeKey(kind, host), label: `Always allow host ${labelTarget(host, 'end')}` }
  return { key: scopeKey(`${kind} url`, url), label: `Always allow URL ${labelTarget(url, 'start')}` }
}
```

- Что делает: берёт host с портом разбором URL и ставит его и в ключ, и на кнопку. URL без host-а или невалидный помнится сам по
  себе, под отдельным видом ключа. Длинный host режется с начала, URL — с конца.
- Почему здесь: подпись с host-ом — пункт 2 ticket-а. Отдельный ключ для невалидного URL — чтобы "Always allow URL
  example.com" не открывал весь host `example.com`.
- Без него: `https://github.com@evil.example.org/x` читается как github.com, а помнится `evil.example.org`.
- Требование: [Что делаем, пункт 2](../issues/256-always-allow-для-monitor-и-других-shell-инструментов.md#что-делаем)
- Риски и пробелы test-ов: http и https одного host-а не различаются. Как длинная подпись стоит на узкой карточке,
  глазами не проверено.

## 5. Driver говорит gate-у «не отвечать из памяти»

Code: `src/main/vendors/claude/session.ts:284-289` · key lines: 284, 288

```ts
    const scope = options.suppressAlwaysAllowRule === true ? null : claudeAlwaysScope(toolName, input)
    const offered = CLAUDE_PERMISSION_OPTIONS.flatMap((option) => (option.kind !== 'allow_always' ? [{ ...option }] : scope === null ? [] : [{ ...option, label: scope.label }]))
    const picked = await asker.ask({
      subject: toolName,
      remember: scope?.key ?? null,
      toolName,
```

- Что делает: `suppressAlwaysAllowRule` и вызов без ключа дают `remember: null` вместо пропущенного поля.
- Почему здесь: ticket просит явное поле в `PermissionAsk`; `null` в уже существующем `remember` обходится без второго
  поля, которое могло бы ему противоречить.
- Без него: gate берёт ключом `subject`, то есть имя инструмента, и отвечает запомненным.
- Требование: [Что делаем, пункт 5](../issues/256-always-allow-для-monitor-и-других-shell-инструментов.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 6. Gate с `null` не ищет и не запоминает

Code: `src/main/agent/permissions.ts:111-116` · key lines: 114, 115

```ts
  readonly ask = (request: PermissionAsk): Promise<string | null> => {
    const parked = request.parked !== undefined
    const productWrite = request.productWrite !== undefined
    const key = request.remember === undefined ? request.subject : request.remember
    const remembered = parked || productWrite || key === null ? undefined : this.remembered.get(key)
    if (remembered !== undefined) return Promise.resolve(remembered)
```

- Что делает: отсутствующее `remember` — ключ `subject`, как у Codex; `null` — ключа нет, поиска в `remembered` нет. Ответ
  на такой request не запоминается, а чужое "Always allow" его не закрывает: `null` не равен ни одному ключу.
- Почему здесь: ticket называет `ask` в `src/main/agent/permissions.ts`.
- Без него: "Always allow this tool" на MCP-инструмент отвечает на request, который Claude Code запретил запоминать.
- Требование: [Что делаем, пункт 5](../issues/256-always-allow-для-monitor-и-других-shell-инструментов.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 7. Что сознательно не меняли

- Codex: его `remember` не задан, ключ — `subject`, как раньше.
- cwd не в ключе. Папку shell-а worfy узнать может (hook PreToolUse), вопреки причине в ticket-е; решение ticket-а при
  этом исполнено, расхождение записано в «Итог».
- Guards Product Session и памяти не знают Monitor — вне ticket-а.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9`
  — exit 0; до правки 41 test из 119 красный. После круга 1 review — 159 test-ов.
- 14 соседних файлов (карточка, park, Codex, Profile proposal, auto-approve) — exit 0.
- 31 мутант (15 до review, 16 после: план, порт, MCP-сервер, Skill, SendMessage, remote и другие) — каждый красный.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast локально не запускался: полный набор — CI.

## Проверить себя

1. Почему Monitor с `command` и `ws` сразу не предлагает "Always allow"?
   - Строки: `src/main/vendors/claude/session.ts:231-250`
   - Ответ: поля `ws` нет среди известных полей shell-вызова, а чем такой вызов займётся, worfy не знает; ключ по одной
     команде покрыл бы и WebSocket.
2. Почему `remember: null`, а не пропущенное поле?
   - Строки: `src/main/agent/permissions.ts:111-116`
   - Ответ: пропущенное поле значит «ключ — `subject`», и gate ответил бы запомненным ответом на весь инструмент.
3. Почему длинный host на кнопке теряет начало, а не конец?
   - Строки: `src/main/vendors/claude/session.ts:186-192`
   - Ответ: чей это host, говорит конец; с обрезанным концом `github.com.….evil.example.org` читался бы как github.com.
