# Code story — worfy-polish 556: Чат Assistant-а получает полную свободу: файлы, терминал, сеть, GitHub, skills

Kind: pr · Epic: worfy-polish · Ticket: 556 · PR: - · Language: ru

## 1. Что было не так

У Session Assistant-а были только tools `worfy-app`. На просьбу про PR команды или Schedule чат гадал: не видел ни GitHub, ни репозиторий, ни текст skill-а,
который сам вписывал в Prompt. Владелец отменил эту границу для чата; у автоматических пробуждений она остаётся.

- Требование: [Что делаем](../issues/556-assistant-chat-full-freedom.md#что-делаем)

## 2. Кто получает полные права

Code: `src/main/vendors/claude/assistant-session.ts:147-164` · key lines: 148, 160

```ts
  const { chat, freedom } = spec
  const full = chat !== undefined && freedom !== undefined ? { chat, freedom } : null
  const { server, instructions } = await worfyAppForSession({ sessionId: spec.sessionId, ...(full === null ? {} : { full: true }) })
  const input: AssistantSessionOptionsInput = {
    cwd,
    env: (await agentEnv()).env,
    runtime: { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch },
    sessionId: spec.sessionId,
    ...(chat === undefined ? {} : { chat }),
    server,
    instructions,
    harnessPlugin: sessionHarnessPlugin(currentHarness().kind),
  }
  if (full === null) return query({ prompt, options: assistantSessionOptions(input) })
  const { assistantChatOptions } = await import('./assistant-chat-options')
  // Claude Code compares a deny rule with the path it was given and with the real one.
  const dataFolders = [...new Set([dataRoot(), realpathSync.native(dataRoot())])]
  return query({ prompt, options: assistantChatOptions({ ...input, ...full, dataFolders }) })
```

- Что делает: полные options собираются, только когда в задании Session есть и `chat`, и `freedom`. Иначе работает прежняя функция `assistantSessionOptions`.
- Почему здесь: файл назван в Ticket-е. Одно место запускает и чат, и пробуждения, и пробуждение `freedom` не передаёт.
- Без него: либо чат остался бы без tools, либо чужой текст в пробуждении получил бы Bash без человека рядом.
- Требование: [Что делаем](../issues/556-assistant-chat-full-freedom.md#что-делаем)
- Риски и пробелы test-ов: options пробуждения сверены целиком, а настоящий Claude Code запущен с подставным API. С входом пользователя и его MCP-серверами не запускался.

## 3. Права берутся на каждое сообщение

Code: `src/main/assistant/session/freedom.ts:40-53` · key lines: 44, 50

```ts
export async function chatMay(source: ChatFreedomSource, before: Pick<ChatConversation, 'rights' | 'facts'> | null): Promise<ChatMay> {
  const rights = source.rights()
  const last = before?.rights ?? 'own-data'
  const known = before?.facts ?? null
  if (rights === 'own-data') return { rights, lines: before !== null && last === 'everything' ? ['', NARROWED] : [], facts: known }
  const facts = await source.facts()
  const digest = facts === null ? known : factsDigest(facts)
  return {
    rights,
    freedom: source.freedom(),
    lines: [...(before !== null && last === 'own-data' ? ['', WIDENED] : []), ...(facts === null || digest === known ? [] : factsLines(facts, known !== null))],
    facts: digest,
  }
}
```

- Что делает: читает переключатель, собирает факты о Machine и Project-ах и решает, что сказать модели: права изменились, факты изменились или ничего.
- Почему здесь: Ticket требует, чтобы смена переключателя действовала со следующего сообщения, а беседа продолжалась.
- Без него: модель верила бы своим прежним словам «у меня нет таких tools», а факты шли бы в каждом сообщении или никогда.
- Требование: [Что делаем](../issues/556-assistant-chat-full-freedom.md#что-делаем)
- Риски и пробелы test-ов: если Profile читается дольше 5 секунд, сообщение уходит с прежними фактами, новые придут со следующим.

## 4. Вопрос без ответа — отказ

Code: `src/main/vendors/claude/assistant-chat-options.ts:109-122` · key lines: 110, 114, 117

```ts
export function chatCanUseTool(asker: PermissionAsker, waitMs: number = CHAT_QUESTION_WAIT_MS): CanUseToolHandler {
  const once: PermissionAsker = { ...asker, ask: (request) => asker.ask({ ...request, remember: null, options: request.options.filter((option) => option.kind !== 'allow_always') }) }
  const ask = claudeCanUseTool(once)
  return async (tool, input, options) => {
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(), waitMs)
    try {
      const answer = await ask(tool, input, { ...options, signal: AbortSignal.any([options.signal, late.signal]) })
      return answer.behavior === 'deny' && late.signal.aborted ? { behavior: 'deny', message: CHAT_QUESTION_UNANSWERED } : answer
    } finally {
      clearTimeout(timer)
    }
  }
}
```

- Что делает: отдаёт вопрос Claude Code человеку, убирает «всегда» и через 5 минут отказывает со словами для модели, что делать дальше.
- Почему здесь: Ticket просит взять готовый gate обычной Session. Срок выбран исполнителем: пока чат ждёт, за ним в очереди стоят пробуждения.
- Без него: вопрос держал бы Session до предела в 15 минут или, с «всегда», одно согласие открыло бы и следующие удаления.
- Требование: [Что делаем](../issues/556-assistant-chat-full-freedom.md#что-делаем)
- Риски и пробелы test-ов: Claude Code спрашивает не о каждом `rm -rf`: одна названная папка удаляется без вопроса. Там стоит только правило чата.

## 5. Аккаунт GitHub по папке

Code: `harness/shims/account.sh:62-68` · key lines: 64, 65

```sh
    [ -n "$2" ] || worfy_refuse "$worfy_account" 'gh is not installed'
    # gh prefers a token of its environment to the account asked.
    worfy_token=$(unset GH_TOKEN GITHUB_TOKEN; "$2" auth token -u "$worfy_account" 2>/dev/null) || worfy_token=
    [ -n "$worfy_token" ] || worfy_refuse "$worfy_account" 'gh gives no token of it'
    GH_TOKEN=$worfy_token
    export GH_TOKEN
}
```

- Что делает: берёт token аккаунта Project-а и кладёт его в окружение одной программы, `gh` или `git`. Нет token-а — команда не выполняется.
- Почему здесь: чат работает в папках многих Project-ов из одного shell-а, поэтому один `GH_TOKEN` на Session, как у Session Project-а, был бы чужим во всех папках, кроме одной.
- Без него: комментарий или push ушёл бы от имени не того аккаунта.
- Требование: [Что делаем](../issues/556-assistant-chat-full-freedom.md#что-делаем)
- Риски и пробелы test-ов: test-ы идут с подставным `gh`. Команды через PowerShell на Windows этот путь не проходят.

## 6. Token не попадает в окно

Code: `src/main/assistant/session/runner.ts:146-149` · key lines: 149

```ts
    const { limits, now } = this.options.chat
    const text = played.result?.event.text ?? null
    // The Chat may run gh (worfy-polish ticket 556): a token of GitHub it reads does not go on into the window and its file.
    return { ...run, outcome: outcomeOf(played), text: text === null ? null : withoutGithubTokens(text), trouble: troubleOf(played, began, limits(), now()) }
```

- Что делает: вырезает token-ы GitHub из ответа до того, как его увидит окно и запишет файл.
- Почему здесь: Ticket требует, чтобы token не попадал в ответы; через это место проходит каждый ответ чата.
- Без него: token, который напечатала команда и повторила модель, остался бы в истории чата.
- Требование: [Готово, когда](../issues/556-assistant-chat-full-freedom.md#готово-когда)
- Риски и пробелы test-ов: узнаются только token-ы GitHub. Transcript самого Claude Code этим не чистится.

## 7. Что сознательно не меняли

- Пробуждения: options, tools и текст правил прежние.
- Показ шагов, Stop и своя очередь чата — Ticket 558; вызов функций worfy — Ticket 557.
- Masking чат не покрывает, обход закрытых файлов через Bash не ловится: это уровень любой Session.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/assistant-session-claude.test.ts` — exit 0, 21 test: настоящий Claude Code с временным HOME и подставным API.
- Module test-ы Assistant-а, 11 файлов — exit 0, 301 test.
- `bash harness/hooks/tests/gh-account-shims.test.sh` — exit 0; `bash harness/hooks/tests/rules-hooks.test.sh` — exit 0.
- Восемь мутантов правил из шагов 3–6 — каждый красный.

## Проверить себя

### 1. Почему чату не подошёл `GH_TOKEN`, который Harness ставит обычной Session?
Ответ: он один на Session, а чат работает в папках многих Project-ов. Аккаунт нужен по папке каждой команды, и token получает только сама программа.
Строки: `harness/shims/account.sh:64-67`

### 2. Человек перевёл переключатель на «Only worfy’s own data» посреди беседы. Что получит следующее сообщение?
Ответ: ту же беседу, но без `freedom`, то есть прежние узкие options, и одну строку для модели о том, что права сузились.
Строки: `src/main/assistant/session/freedom.ts:41-44`

### 3. Почему после отказа по времени модель получает другой текст, чем после Deny?
Ответ: никто не ответил, и это не отказ человека. Модель должна закончить ответ и назвать команду, чтобы человек вернулся к ней сам.
Строки: `src/main/vendors/claude/assistant-chat-options.ts:114-117`
