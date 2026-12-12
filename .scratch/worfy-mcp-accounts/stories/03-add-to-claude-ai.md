# Code story — worfy-mcp-accounts 03: «Add to claude.ai» — `claude mcp add --web` с папкой аккаунта Project-а, install link как запасной путь

Kind: pr · Epic: worfy-mcp-accounts · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Slack в каталоге worfy нет: его сервер пускает только зарегистрированное приложение Slack, и Slack бывает только
connector-ом claude.ai. Connector живёт в аккаунте claude.ai, а при нескольких аккаунтах Claude человек не знал, в какой
аккаунт его добавить, и worfy не мог помочь: API у claude.ai нет. Claude Code 2.1.332 из пакета SDK на
`claude mcp add --web` отвечает «--web isn't available yet» и кодом 1 (проверка Orchestrator-а 2026-12-12), поэтому
сегодня работает только install link.

- Требование: [Что происходит](../issues/03-add-to-claude-ai.md#что-происходит)

## 2. Строки «claude.ai only» и install link — данные, а не каталог

Code: `src/shared/integrations/catalogue.ts:181-188` · key lines: 183, 185

```ts
export const CLAUDE_AI_ONLY: readonly ClaudeAiOnlyEntry[] = [
  {
    key: 'slack',
    name: 'Slack',
    url: 'https://mcp.slack.com/mcp',
    hint: 'Slack lets in only its registered apps: the connector lives in your claude.ai account and reaches Claude Sessions from there.',
  },
]
```

- Что делает: отдельный список сервисов, которые бывают только connector-ом claude.ai; первый — Slack с адресом его
  сервера MCP. Это не `CatalogueEntry`: Integration из такой строки не добавляется. Рядом `claudeAiInstallLink` собирает
  ссылку формы custom connector-а claude.ai с именем и адресом.
- Почему здесь: Ticket называет `src/shared/integrations/catalogue.ts` в «Где в коде» («строки «claude.ai only»»). Адрес
  Slack — из spec-а `worfy-integrations` (решение 6) и заметки о внешних источниках; почему список отдельный от
  каталога — не записано, кроме того, что Integration для Slack worfy держать не может (ADR-0111, п. 6).
- Без него: экрану и main не из чего брать имя и адрес для `--web` и для install link.
- Требование: [Что строить, п. 3](../issues/03-add-to-claude-ai.md#что-строить)
- Риски и пробелы test-ов: адрес Slack не проверялся запросом в этом Ticket-е; test сверяет только первую строку списка.

## 3. Аккаунт Project-а и Codex решаются в одном месте

Code: `src/main/ipc/integrations.ts:405-411` · key lines: 407, 408, 410

```ts
  const projectClaude = (projectId: string): { codex: boolean; account: VendorAccount } => {
    const settings: ProjectSettings = readProjectSettings(dataDirOf(projectId))
    const id = projectVendorAccount(settings, 'claude')
    const account = accountsOf().find((each) => each.vendor === 'claude' && each.id === id) ?? (id === firstVendorAccountId('claude') ? firstVendorAccount('claude') : undefined)
    if (account === undefined) throw new Error("the Project's Claude account is not on this Machine: choose another in Project settings")
    return { codex: settings.defaultVendor === 'codex', account }
  }
```

- Что делает: берёт аккаунт Claude Project-а через `projectVendorAccount` и находит его среди аккаунтов Machine; аккаунт,
  которого на Machine нет, — отказ. Project на Codex — тот, у которого `defaultVendor` равен `codex`. Им пользуются оба
  канала: подсказка (`integrations.claudeAi`) и запуск (`integrations.addToClaudeAi`).
- Почему здесь: Ticket называет `src/main/ipc/integrations.ts` в «Где в коде». Отказ вместо первого аккаунта — чтобы
  connector не попал в чужой аккаунт: это сказано в комментарии над функцией, в Ticket-е и spec-е не записано.
- Без него: подсказка и запуск могли бы назвать разные аккаунты, а Project на Codex получил бы кнопку (решение
  советника 7).
- Требование: [Что строить, п. 2 и 4](../issues/03-add-to-claude-ai.md#что-строить)
- Риски и пробелы test-ов: «Project на Codex» — только `defaultVendor`; Project, у которого Vendor по умолчанию не задан, а
  Session-ы идут на Codex, кнопку видит. Отказ для аккаунта, которого нет на Machine, проверяет contract test (мутант
  «взять первый аккаунт» — красный).

## 4. `--web` с папкой аккаунта, при отказе — install link

Code: `src/main/ipc/integrations.ts:487-511` · key lines: 498, 499, 508, 509

```ts
    defineHandler(integrationsAddToClaudeAi, async ({ projectId, service }) => {
      const entry = claudeAiOnlyEntry(service)
      if (entry === undefined) throw new Error(`"${service}" is not a row «claude.ai only»`)
      const { codex, account } = projectClaude(projectId)
      if (codex) throw new Error('the Project runs on Codex: a claude.ai connector does not reach Codex Sessions')
      const binary = await claudeAiOf.binary()
      let refusal: string | null = 'no Claude Code binary in this build'
      let page: string | null = null
      if (binary !== undefined) {
        const env = await claudeAiOf.env()
        // The first account is the folder Claude Code uses now, with no variable of its own (src/shared/vendors/account.ts).
        const folderEnv = account.folder === null ? env : { ...env, CLAUDE_CONFIG_DIR: account.folder }
        const run = await runClaude(binary, ['mcp', 'add', '--web', entry.name, entry.url], folderEnv, {
          timeoutMs: claudeAiOf.timeoutMs ?? CLAUDE_AI_TIMEOUT_MS,
          killAfterMs: claudeAiOf.killAfterMs ?? CLAUDE_AI_KILL_AFTER_MS,
        })
        refusal = refusalOf(run)
        page = claudeAiPageOf(`${run.stdout}\n${run.stderr}`)
      }
      // Accepted: the page Claude Code names, else the account's connectors, where Connect is clicked. Refused: the
      // install link, which only fills claude.ai's form in, in whichever account the browser is signed in to.
      const url = refusal === null ? (page ?? CLAUDE_AI_CONNECTORS_URL) : claudeAiInstallLink(entry)
      await claudeAiOf.open(url)
      return { way: refusal === null ? ('web' as const) : ('link' as const), url, refusal, account: claudeAiAccount(account) }
    }),
```

- Что делает: запускает `claude mcp add --web <имя> <адрес>` (WORFY_CLAUDE или binary SDK) с `CLAUDE_CONFIG_DIR` папки
  аккаунта; у первого аккаунта переменная не добавляется. `runClaude` закрывает stdin и ограничивает запуск 2 минутами.
  Код 0 — открывается страница claude.ai из вывода, иначе страница connector-ов; любой отказ — install link, и ответ
  несёт причину.
- Почему здесь: Ticket: «`claude mcp add --web <name> <url>` с папкой аккаунта Project-а… Если `--web` недоступен —
  install link»; бриф: при ненулевом коде (это сообщение или любой отказ) — install link. Какую страницу открыть после
  принятого `--web`, не записано: взята страница из вывода команды, а без неё — страница connector-ов (shortcut).
- Без него: connector попал бы в аккаунт, под которым вошёл браузер, а не в аккаунт Project-а; на сегодняшнем Claude
  Code кнопка ничего бы не открыла.
- Требование: [Что строить, п. 1–2](../issues/03-add-to-claude-ai.md#что-строить), [Test-ы](../issues/03-add-to-claude-ai.md#test-ы)
- Риски и пробелы test-ов: принятый `--web` проверен только заменой Claude Code; ждёт ли настоящий браузер и сам ли
  открывает страницу — неизвестно. Предел 2 минуты — догадка, записанная как shortcut в коде.

## 5. Зависший Claude Code не держит ответ

Code: `src/main/ipc/integrations.ts:229-255` · key lines: 232, 235, 252, 255

```ts
    timers.push(
      setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        timers.push(
          setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
          }, limits.killAfterMs),
        )
      }, limits.timeoutMs),
    )
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < CLAUDE_AI_OUTPUT_LIMIT) stdout += chunk
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (stderr.length < CLAUDE_AI_OUTPUT_LIMIT) stderr += chunk
    })
    const ended = (code: number | null): ClaudeRun => ({ code, stdout, stderr, failure: timedOut ? `Claude Code did not answer in ${limits.timeoutMs / 1000} s` : null })
    // A program that did not start gets `error` and no `exit`.
    child.on('error', (error: NodeJS.ErrnoException) => {
      settle({ code: null, stdout, stderr, failure: `Claude Code did not start (${error.code ?? error.name})` })
    })
    child.on('exit', (code) => {
      timers.push(setTimeout(() => settle(ended(code)), CLAUDE_AI_DRAIN_MS))
    })
    // `close` comes after `exit`, once the output is read to its end.
    child.on('close', (code) => settle(ended(code)))
```

- Что делает: на пределе — SIGTERM, через `killAfterMs` (5 с) — SIGKILL, если процесс ещё жив. Ответ приходит по `close`,
  а самое позднее через секунду после `exit`, поэтому потомок, который держит открытым stdout, ответ не задержит. Предел
  и паузу до SIGKILL test передаёт через `ClaudeAiDeps`; в продукте предел — 2 минуты.
- Почему здесь: из review PR (verdict r1): без этого зависший `claude mcp add --web` оставлял бы `integrations.addToClaudeAi`
  без ответа, а кнопку — на «Adding…» навсегда. В Ticket-е не записано.
- Без него: процесс, который не завершается на SIGTERM, или потомок с открытым pipe держали бы IPC без ответа.
- Требование: [Готово, когда, п. 2](../issues/03-add-to-claude-ai.md#готово-когда)
- Риски и пробелы test-ов: случай с потомком, который держит pipe, test-ом не проверен; SIGTERM и SIGKILL проверяют два
  случая stub-а (`wait` и `hang`) — мутанты без каждого из них красные. На Windows `kill` завершает процесс сразу.

## 6. Почему отказ — с причиной

Code: `src/main/ipc/integrations.ts:260-266` · key lines: 262, 263

```ts
function refusalOf(run: ClaudeRun): string | null {
  if (run.failure !== null) return run.failure
  if (run.code === 0) return null
  const line = stderrLine(run.stderr) ?? stderrLine(run.stdout)
  const exit = `Claude Code exited with ${run.code === null ? 'a signal' : String(run.code)}`
  return line === null ? exit : `${exit}: ${line.slice(0, 300)}`
}
```

- Что делает: отказ — это сбой запуска (нет программы, нет ответа), или ненулевой код с первой строкой stderr. Готовый
  помощник `stderrLine` взят из `src/main/agent/env.ts`.
- Почему здесь: Ticket разрешает `env.ts` «только чтение, если хватает готового помощника»; показать причину отказа
  человеку — из брифа (install link, «и шаг называет причину»), в Ticket-е не записано.
- Без него: шаг сказал бы «install link» без объяснения, почему не `--web`.
- Требование: [Готово, когда, п. 2](../issues/03-add-to-claude-ai.md#готово-когда)
- Риски и пробелы test-ов: сигнал без кода выхода test-ом не проверен.

## 7. Экран спрашивает main, предлагать ли кнопку

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:94-105` · key lines: 95, 99

```tsx
  const [claudeAi, setClaudeAi] = useState<{ offered: boolean; account: ClaudeAiAccount } | null>(null)
  const claudeAiShown = claudeAi?.offered === true ? claudeAiRows(query) : []

  useEffect(() => {
    let active = true
    void call('integrations.claudeAi', { projectId: project.id }).then((result) => {
      if (active && result.ok) setClaudeAi(result.value)
    })
    return () => {
      active = false
    }
  }, [call, project.id])
```

- Что делает: Add integration при открытии спрашивает `integrations.claudeAi`; группа «claude.ai only», строка с
  аккаунтом и «Browse Claude Marketplace» видны только при `offered: true`. Кнопка строки открывает шаг `AddToClaudeAi`
  (`src/renderer/integrations/dialogs.tsx`), который снова называет аккаунт и после запуска говорит, что открылось.
- Почему здесь: Ticket называет `AddIntegrationDialog.tsx` и `dialogs.tsx` в «Где в коде» («кнопка, подсказка, ссылка
  «Browse Claude Marketplace»»). Канал `local`: подсказка несёт email; на Linked machine он закрыт, и группа не видна.
- Без него: Project на Codex увидел бы кнопку (история 14), а подсказка не назвала бы аккаунт (история 12).
- Требование: [Что строить, п. 2–4](../issues/03-add-to-claude-ai.md#что-строить)
- Риски и пробелы test-ов: e2e этого экрана локально не запускался (правило владельца); вид экрана глазами не проверен.

## 8. Что сознательно не меняли

- ADR не писали: Ticket говорит «этот Ticket ADR не пишет»; дополнение к ADR-0111 — Ticket 04 Epic-а.
- worfy не пишет конфигурацию Claude Code и не хранит connector: его держит claude.ai.
- Предел 2 минуты не поднимали: test передаёт короткий через `ClaudeAiDeps`.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` по 17 файлам unit и contract test-ов затронутых модулей — exit 0.
- `node scripts/vitest-electron.mjs test/contract/integrations-claude-ai.test.ts` — exit 1 до реализации (9 красных),
  exit 0 после.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: без `CLAUDE_CONFIG_DIR` — 2 красных; install link заменён страницей claude.ai — 2; аккаунт, которого нет на
  Machine, заменён первым — 1; группа для Project-а на Codex — 1; подсказка без email и организации — 3; без SIGTERM на
  пределе — 1; без SIGKILL после него — 1.

## Проверить себя

1. Claude Code 2.1.332 выходит с кодом 1. Что откроется в браузере и почему человеку всё равно надо смотреть на аккаунт?
   - Ответ: install link: `refusal` не null, и `url` — `claudeAiInstallLink`. Ссылка только заполняет форму claude.ai в
     том аккаунте, под которым вошёл браузер, а не в аккаунте папки Project-а.
   - Строки: `src/main/ipc/integrations.ts:508`
2. Project работает под первым аккаунтом Claude. Какую папку получит `claude mcp add --web`?
   - Ответ: никакой переменной: у первого аккаунта `folder` равен null, env передаётся как есть, и Claude Code берёт ту
     папку, которой пользуется сейчас.
   - Строки: `src/main/ipc/integrations.ts:498`
3. Почему Project на Codex не видит группу «claude.ai only» даже до ответа main?
   - Ответ: пока ответа нет, `claudeAi` равен null, а группа показывается только при `offered === true`; Codex main
     отвечает `offered: false`.
   - Строки: `src/renderer/integrations/AddIntegrationDialog.tsx:95`, `src/main/ipc/integrations.ts:410`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of #2884 (worfy-mcp-accounts/03), head 30fe6a7e3b71e0f837533cb069e2ddceb9b6c59a, by the Orchestrator: the delta against r1 (0b08df290) only.
>
> - [med r1] src/main/ipc/integrations.ts — the limit and the SIGKILL delay come through ClaudeAiDeps (timeoutMs, killAfterMs), defaults 2 min and 5 s; the product limit is unchanged. The stub got `wait` (ends on SIGTERM) and `hang` (ignores it); the contract test asserts for each: the process is gone (kill(pid, 0) throws), the answer is the install link with «did not answer», in time. Mutants: no SIGTERM → red (wait case); no SIGKILL → red (hang case).
> - [low r1] SIGTERM at the limit, SIGKILL after killAfterMs if exitCode and signalCode are still null; the answer settles once on `close`, or at most 1 s after `exit` (pipes destroyed), timers cleared on settle — a grandchild holding the pipe cannot hold the IPC. Read the code: settle is idempotent; the error path settles without exit.
> - [low r1] test/contract/integrations-linked-machine.test.ts — integrations.claudeAi and integrations.addToClaudeAi added to local().
> Implementer runs on the head: 17 unit and contract files exit 0 (294 tests); pnpm typecheck exit 0; pnpm lint exit 0; story-check exit 0; no stub process left.
>
> Review depth: medium — ticket header (narrow round by the Orchestrator)
> Review tokens: not measured
