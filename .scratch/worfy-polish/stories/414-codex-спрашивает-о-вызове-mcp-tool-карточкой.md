# Code story — worfy-polish 414: Codex спрашивает о вызове MCP tool карточкой, а не получает отказ

Kind: pr · Epic: worfy-polish · Ticket: 414 · PR: - · Language: ru

## 1. Что было не так

В «Read only» и «Auto» Codex спрашивает о вызове MCP tool запросом `mcpServer/elicitation/request`. worfy отвечал на него ошибкой: карточки
не было, вызов падал, а агенту это выглядело как отказ человека. Не работали и tools самого worfy.

- Требование: [Что происходит](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#что-происходит)

## 2. Свой вопрос Codex и вопрос MCP server-а

Code: `src/main/vendors/codex/session.ts:825-840` · key lines: 826, 828, 840

```ts
    const elicitation = request.method === 'mcpServer/elicitation/request'
    if (elicitation && !isMcpToolApproval(request)) {
      // The MCP server itself asks the person for input: worfy has no form for it, so it goes on without.
      server.respond(request.id, MCP_INPUT_DECLINED)
      this.out.push({ type: 'notice', kind: 'notification', text: boundedText(mcpInputNotice(request.params.serverName)) })
      return
    }
    if (!elicitation && !isApprovalRequest(request)) {
      server.respondError(request.id, METHOD_NOT_FOUND, `worfy does not answer ${request.method}`)
      this.out.push({ type: 'unknown', sdkType: request.method })
      return
    }
    // An approval of another thread is a Subagent's, which works on after the Session's own turn (worfy-polish ticket 408).
    const { threadId, turnId } = request.params
    const agent = this.threadId !== '' && threadId !== this.threadId ? threadId : null
    const ask = { ...(elicitation ? mcpToolAsk(request, this.items.mcpCalls(threadId)) : approvalAsk(request, this.items.item(request.params.itemId))), agent }
```

- Что делает: одобрение вызова идёт дальше тем же путём, что команда и правка файла: карточка, thread Subagent-а, отказ без человека. Форму с полями или страницу, о которой просит сам MCP server, отклоняет ответом `decline` и пишет об этом строку в Session.
- Почему здесь: ticket называет `asked` в этом файле; общий путь даёт запросу правила тикета 408 без второй копии.
- Без него: любой такой запрос получает ошибку, и человека никто не спрашивает.
- Требование: [Что делаем](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#что-делаем)
- Риски и пробелы test-ов: проверено на fake app-server и на живой записи запроса, не на настоящем Codex. Запрос вида `url` в живой записи не встречался, он собран по схеме.

## 3. Карточка

Code: `src/main/vendors/codex/approvals.ts:301-324` · key lines: 306, 308, 314, 322

```ts
export function mcpToolAsk(request: McpElicitation, running: readonly McpCall[]): Omit<PermissionAsk, 'signal'> {
  const { serverName: server, message } = request.params
  const meta = record(request.params._meta)
  const params = meta['tool_params']
  const named = MCP_QUESTION.exec(message)?.[1]
  const calls = running.filter((call) => call.server === server && (named === undefined || call.tool === named) && (params === undefined || isDeepStrictEqual(call.arguments, params)))
  const call = calls.length === 1 ? calls[0] : undefined
  const tool = named ?? call?.tool
  const name = tool === undefined ? 'mcpToolCall' : `mcp__${server}__${tool}`
  const args = params ?? call?.arguments ?? {}
  const session = tool !== undefined && [meta['persist']].flat().includes('session')
  return {
    subject: tool === undefined ? `a tool of the MCP server ${server}` : name,
    remember: null,
    toolName: name,
    toolUseId: call?.id ?? null,
    input: tool === undefined ? { server, arguments: args } : args,
    title: `Codex wants to call ${tool === undefined ? 'a tool' : `the tool ${visible(tool)}`} of the MCP server ${visible(server)}`,
    description: named === undefined && text(message) !== null ? visible(message) : null,
    blockedPath: null,
    suggestions: [],
    options: CODEX_APPROVAL_OPTIONS.filter((option) => option.id !== 'cancel' && (session || option.kind !== 'allow_always')).map((option) => ({ ...option, ...(option.kind === 'allow_always' ? { label: MCP_SESSION_LABEL } : {}) })),
  }
}
```

- Что делает: называет server, tool и аргументы. Tool берёт из вопроса Codex, а сам вызов ищет среди идущих в том же thread-е; два одинаковых — вызов не назван. «Accept this tool for this Session» есть, только когда его предлагает Codex и tool известен.
- Почему здесь: ticket называет `approvals.ts`, где собираются карточки остальных запросов Codex.
- Без него: карточка не знала бы, о каком вызове речь; без `remember: null` ответ «на Session» остался бы в gate worfy и после Restart пропускал бы вызов без вопроса.
- Требование: [Что делаем](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#что-делаем)
- Риски и пробелы test-ов: имя tool-а читается из английского текста вопроса; если Codex сменит слова, tool назовёт найденный вызов, а карточка покажет сам вопрос.

## 4. Ответ в форме Codex

Code: `src/main/vendors/codex/approvals.ts:327-330` · key lines: 328, 329

```ts
export function mcpToolResponse(decision: CodexDecision): McpServerElicitationRequestResponse {
  if (decision === 'decline' || decision === 'cancel') return { action: decision, content: null, _meta: null }
  return { action: 'accept', content: {}, _meta: decision === 'acceptForSession' ? { persist: 'session' } : null }
}
```

- Что делает: переводит ответ карточки в `action`, `content` и `_meta`. «Accept this tool for this Session» — это accept с `persist: "session"`.
- Почему здесь: ответы команд и файлов устроены иначе (`decision`), поэтому форма ответа хранится рядом с каждым открытым запросом.
- Без него: Codex не прочитал бы ответ, а Interrupt и закрытие оставили бы вызов висеть.
- Требование: [Готово, когда](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#готово-когда)
- Риски и пробелы test-ов: Accept сверен с живой записью, все ответы — со схемой. `persist` в ответе взят из исходников Codex 0.166.0, живой записи такого ответа нет.

## 5. Без человека

Code: `src/main/vendors/codex/session.ts:880-890` · key lines: 881, 882, 887

```ts
    const mcp = request.method === 'mcpServer/elicitation/request'
    const { request: judged, cwd, grantRoot } = mcp ? mcpPolicyRequest(ask) : policyRequestOf(request, ask)
    const refused = mcp && approval.judgePush !== undefined && this.mcpIntegrations.has(request.params.serverName)
    // The whole environment, for what its presence changes (IFS, BASH_ENV…), and no variable with a known value: the
    // owner's shell_environment_policy.include_only may leave any out of the command's shell, a pinned one too (codexPinned).
    const where = { cwd: judged.tool === 'fileChange' ? this.opts.cwd : cwd, scratchpad: null, ...(this.processEnv === null ? {} : { env: this.processEnv }), known: [] }
    const failed: Decision = { outcome: 'deny', rule: 'policy-failed', hint: null, targets: [] }
    void (refused ? Promise.resolve(SCHEDULED_INTEGRATION_REFUSED) : approval.judge(judged, where))
      .catch(() => failed)
      .then(async (decision) => {
        const final = withGrantRoot(decision, grantRoot)
```

- Что делает: policy судит вызов по имени tool-а, а она MCP tools не знает и откладывает их для владельца, как на Claude Code. В запуске по расписанию вызов tool-а Integration отклоняется сразу, без ожидания.
- Почему здесь: ticket называет `judged` и требует не расширять policy и оставить правило тикета 373.
- Без него: запрос о записи через Integration в запуске по расписанию ждал бы ответа до 60 минут, вместо отказа сразу.
- Требование: [Что делаем](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#что-делаем)
- Риски и пробелы test-ов: отклоняется любой вызов Integration-а, о котором Codex спросил, даже если он только читает. Сегодня этот отказ не срабатывает: unattended Codex работает в Full access с `approvalPolicy: never` и ничего не спрашивает. Integration не даёт такому запуску только выключенный «Available to Autopilot».

## 6. Что сознательно не меняли

Policy, gate и `approval_mode` у `profile_propose`. Ответ «always» не предлагается: Codex записал бы его в config человека.

- Требование: [Что делаем](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#что-делаем)

## 7. Как проверено

13 contract test-ов красные на прежнем `session.ts` и зелёные с исправлением; новые test-ы с `--repeats 9`, 122 файла test-ов Codex, permissions и
Auto-approval, `pnpm typecheck`, `pnpm lint` — exit 0. 46 mutant-ов нового кода красные. Для правок после review 11 test-ов были красными до них.

- Требование: [Готово, когда](../issues/414-codex-спрашивает-о-вызове-mcp-tool-карточкой.md#готово-когда)

## Проверить себя

### 1. Почему worfy не запоминает «Accept this tool for this Session» сам?
Ответ: Его помнит Codex, пока жив его процесс. После Restart имя server-а может вести к другому, и память worfy пропустила бы вызов без вопроса.
Строки: `src/main/vendors/codex/approvals.ts:314`

### 2. Что будет с вызовом Integration-а в запуске по расписанию при Auto-approval On?
Ответ: Если Codex спросит, отказ сразу, с правилом `scheduled-write`: policy не спрашивают, карточки нет. Вызов другого MCP server-а откладывается для владельца. Но в Full access, где идут такие запуски, Codex не спрашивает.
Строки: `src/main/vendors/codex/session.ts:882`, `src/main/vendors/codex/session.ts:887`
