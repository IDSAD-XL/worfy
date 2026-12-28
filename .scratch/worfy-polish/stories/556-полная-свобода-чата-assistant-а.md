# Code story — worfy-polish 556: Чат Assistant-а получает полную свободу: файлы, терминал, сеть, GitHub, skills

Kind: pr · Epic: worfy-polish · Ticket: 556 · PR: - · Language: ru

## 1. Что было не так

У Session Assistant-а были только tools `worfy-app`. На просьбу про PR команды или Schedule чат гадал: не видел ни GitHub, ни репозиторий, ни текст skill-а,
который сам вписывал в Prompt. Владелец отменил эту границу для чата; у автоматических пробуждений она остаётся.

- Требование: [Что делаем](../issues/556-полная-свобода-чата-assistant-а.md#что-делаем)

## 2. Кто получает полные права

Code: `src/main/vendors/claude/assistant-session.ts:149-168` · key lines: 150, 162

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
  if (full === null) return observedByLimits(query({ prompt, options: assistantSessionOptions(input) }))
  const [{ assistantChatOptions }, { functionsForChat }] = await Promise.all([import('./assistant-chat-options'), import('../../assistant/calls/app')])
  // Claude Code compares a deny rule with the path it was given and with the real one.
  const known = (folder: string): string[] => [...new Set([folder, existsSync(folder) ? realpathSync.native(folder) : folder])]
  const functions = await functionsForChat(spec.wakeId)
  return observedByLimits(query({ prompt, options: assistantChatOptions({ ...input, ...full, functions, dataFolders: known(dataRoot()), harnessHomes: known(harnessHome()) }) }))
}
```

- Что делает: полные options собираются, только когда в задании Session есть и `chat`, и `freedom`. Иначе работает прежняя функция `assistantSessionOptions`.
- Почему здесь: файл назван в Ticket-е. Одно место запускает и чат, и пробуждения, и пробуждение `freedom` не передаёт.
- Без него: либо чат остался бы без tools, либо чужой текст в пробуждении получил бы Bash без человека рядом.
- Требование: [Что делаем](../issues/556-полная-свобода-чата-assistant-а.md#что-делаем)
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
- Требование: [Что делаем](../issues/556-полная-свобода-чата-assistant-а.md#что-делаем)
- Риски и пробелы test-ов: если Profile читается дольше 5 секунд, сообщение уходит с прежними фактами; дальше сообщения их не ждут, пока чтение снова не успеет вовремя.

## 4. Вопрос без ответа — отказ

Code: `src/main/vendors/claude/assistant-chat-options.ts:120-133` · key lines: 121, 125, 128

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
- Требование: [Что делаем](../issues/556-полная-свобода-чата-assistant-а.md#что-делаем)
- Риски и пробелы test-ов: Claude Code спрашивает не о каждом `rm -rf`: одна названная папка удаляется без вопроса. Там стоит только правило чата.

## 5. Аккаунт GitHub по папке

Code: `harness/shims/account.sh:71-77` · key lines: 73, 74

```sh
    [ -n "$2" ] || { worfy_no_token "$worfy_account" 'gh is not installed'; return 1; }
    # gh prefers a token of its environment to the account asked.
    worfy_token=$(unset GH_TOKEN GITHUB_TOKEN; "$2" auth token -u "$worfy_account" 2>/dev/null) || worfy_token=
    [ -n "$worfy_token" ] || { worfy_no_token "$worfy_account" 'gh gives no token of it'; return 1; }
    GH_TOKEN=$worfy_token
    export GH_TOKEN
}
```

- Что делает: берёт token аккаунта Project-а и кладёт его в окружение одной программы, `gh` или `git`. Нет token-а — `gh` отказывает, а `git` идёт без пароля: push, которому нужен аккаунт, не проходит.
- Почему здесь: чат работает в папках многих Project-ов из одного shell-а, поэтому один `GH_TOKEN` на Session, как у Session Project-а, был бы чужим во всех папках, кроме одной.
- Без него: комментарий или push ушёл бы от имени не того аккаунта.
- Требование: [Что делаем](../issues/556-полная-свобода-чата-assistant-а.md#что-делаем)
- Риски и пробелы test-ов: test-ы идут с подставным `gh`. Мимо идут PowerShell на Windows, `bash -lc`, программа по полному пути и hook-и самого git.

## 6. Token не попадает в окно

Code: `src/main/assistant/session/runner.ts:150-153` · key lines: 153

```ts
    const { limits, now } = this.options.chat
    const text = played.result?.event.text ?? null
    // The Chat may run gh (worfy-polish ticket 556): a token of GitHub it reads does not go on into the window and its file.
    return { ...run, outcome: outcomeOf(played), text: text === null ? null : withoutGithubTokens(text), trouble: troubleOf(played, began, limits(), now()), acted }
```

- Что делает: вырезает token-ы GitHub из ответа до того, как его увидит окно и запишет файл.
- Почему здесь: Ticket требует, чтобы token не попадал в ответы; через это место проходит каждый ответ чата.
- Без него: token, который напечатала команда и повторила модель, остался бы в истории чата.
- Требование: [Готово, когда](../issues/556-полная-свобода-чата-assistant-а.md#готово-когда)
- Риски и пробелы test-ов: узнаются только token-ы GitHub. Transcript самого Claude Code этим не чистится.

## 7. Ответ чата не обрывают молча

Code: `src/main/quit-grace.ts:398-407` · key lines: 400, 401

```ts
  private ask(action: QuitQuestion['action']): Promise<boolean> | null {
    const canvases = this.unsaved()
    const chat = this.chatWorks()
    if (canvases.length === 0 && !chat) return null
    let settle: (lose: boolean) => void = () => undefined
    const answer = new Promise<boolean>((done) => (settle = done))
    this.question = { action, canvases, chat, settle }
    this.showQuestion(this.question)
    return answer
  }
```

- Что делает: перед выходом, «Restart now» и откатом спрашивает, если чат работает, — тем же вопросом, что о несохранённом Canvas. «Restart when idle» и граница Wave ждут чат через `idle()`.
- Почему здесь: чат теперь может быть посреди push-а, а его работы нет среди вызовов обычных Session-ов, за которыми следит отсрочка выхода.
- Без него: worfy перезапустился бы сам посреди ответа, и человек узнал бы об этом из строки «I was turned off before I answered».
- Требование: [Итог](../issues/556-полная-свобода-чата-assistant-а.md#итог)
- Риски и пробелы test-ов: выключение системы не спрашивает. Два процесса с настоящим Electron не запускались, связь в `index.ts` держит contract test.

## 8. Что сознательно не меняли

- Пробуждения: options, tools и текст правил прежние.
- Показ шагов, Stop и своя очередь чата — Ticket 558; вызов функций worfy — Ticket 557.
- Masking в чате не работает, и Settings теперь говорит об этом прямо; обход закрытых файлов через Bash не ловится: это уровень любой Session.
- В паре из двух Machine на вопрос чата отвечают только там, где работает Assistant; на второй стоит карточка без кнопок.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/assistant-session-claude.test.ts` — exit 0, 21 test: настоящий Claude Code с временным HOME и подставным API.
- Все test-ы, имя которых начинается с `assistant`, 78 файлов — exit 0, 1662 test-а.
- `bash harness/hooks/tests/gh-account-shims.test.sh` — exit 0; `bash harness/hooks/tests/rules-hooks.test.sh` — exit 0.
- Мутанты правил: восемь первого круга и двадцать два после review — каждый красный.

## Проверить себя

### 1. Почему чату не подошёл `GH_TOKEN`, который Harness ставит обычной Session?
Ответ: он один на Session, а чат работает в папках многих Project-ов. Аккаунт нужен по папке каждой команды, и token получает только сама программа.
Строки: `harness/shims/account.sh:73-76`

### 2. Человек перевёл переключатель на «Only worfy’s own data» посреди беседы. Что получит следующее сообщение?
Ответ: ту же беседу, но без `freedom`, то есть прежние узкие options, и одну строку для модели о том, что права сузились.
Строки: `src/main/assistant/session/freedom.ts:41-44`

### 3. Почему после отказа по времени модель получает другой текст, чем после Deny?
Ответ: никто не ответил, и это не отказ человека. Модель должна закончить ответ и назвать команду, чтобы человек вернулся к ней сам.
Строки: `src/main/vendors/claude/assistant-chat-options.ts:125-128`
