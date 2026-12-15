# Code story — worfy-profile-proposal 02: Tool `profile_propose` на `worfy-canvas` и запись поля по Accept в main

Kind: pr · Epic: worfy-profile-proposal · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

У агента Project Session не было способа предложить изменение Profile. Hook guard закрывает агенту `profile-set` полей
условия merge, и владелец сам шёл в терминал. Ticket даёт server-у `worfy-canvas` tool `profile_propose`: агент
называет поле, значение и причину, а запись делает main после клика владельца Accept. Карточку и asker поверх
PermissionGate строят Ticket-ы 03–05; здесь tool без asker-а только отказывает.

- Требование: [Что происходит](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-происходит)

## 2. Форма tool-а: без Project-а

Code: `src/shared/canvas/tools.ts:127-131` · key lines: 128, 129, 130

```ts
  profile_propose: {
    field: z.string(),
    value: z.string().max(PROFILE_PROPOSE_VALUE_MAX).nullable(),
    reason: z.string().trim().min(1).max(PROFILE_PROPOSE_REASON_MAX),
  },
```

- Что делает: три аргумента. `field` — любая строка: список полей проверяет handler, чтобы отказ назвал этот список.
  `value` — не длиннее 1000 знаков, null удаляет поле. `reason` — непустой, не длиннее 500 знаков.
- Почему здесь: Ticket, п. 1 «Что делаем», задаёт форму и предел причины; файл назван в «Где в коде». Предел `value`
  добавлен по ревью раунда 1: `workflow.ci_batch_run` — команда shell, и карточка показывает её целиком.
- Без него: tool-а нет в списке server-а, и агенту нечем предложить.
- Требование: [Что делаем, п. 1](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: число 1000 выбрано в этом PR, в Ticket-е не записано.

## 3. Лишний аргумент отвергается, а не отбрасывается

Code: `src/shared/canvas/tools.ts:146-152` · key lines: 146, 151

```ts
const STRICT_TOOLS: ReadonlySet<CanvasToolName> = new Set(['profile_propose'])

/** Parses a tool's arguments: wrong types are refused, undeclared keys dropped (refused for STRICT_TOOLS). */
export function parseToolArgs<Name extends CanvasToolName>(name: Name, args: unknown): z.ZodSafeParseResult<CanvasToolArgs[Name]> {
  const schema = z.object(canvasToolShapes[name])
  return (STRICT_TOOLS.has(name) ? schema.strict() : schema).safeParse(args) as z.ZodSafeParseResult<CanvasToolArgs[Name]>
}
```

- Что делает: для `profile_propose` разбор отвергает ключ, которого форма не объявляет. У остальных tool-ов такие
  ключи по-прежнему отбрасываются.
- Почему здесь: критерий 6 требует, чтобы лишний аргумент отвергался разбором; `parseToolArgs` — единственный разбор
  `canvasToolCaller`.
- Без него: агент, передавший свой `project`, получил бы запись в Project Session-а молча и думал бы, что выбрал другой.
- Требование: [Готово, когда](../issues/02-tool-profile-propose-и-запись-по-accept.md#готово-когда)
- Риски и пробелы test-ов: отказ доходит только до Codex (HTTP) и прямых вызовов. Agent SDK Claude Code разбирает
  аргументы через `z.object(shape)` сам и отбрасывает лишний ключ до нашего разбора. Project при этом всё равно берётся
  из контекста.

## 4. Handler: проверки до карточки, запись по fingerprint

Code: `src/main/mcp/canvas-server.ts:384-408` · key lines: 386, 387, 393, 397, 398, 403

```ts
    profile_propose: async (args, signal) => {
      const { field, value, reason } = args
      if (!isProposable(field)) throw new ToolError(`${field} cannot be proposed: profile_propose takes only ${PROFILE_PROPOSABLE_FIELDS.join(', ')}.`)
      const ask = context.product === true ? undefined : context.profileChange
      const root = context.projectRoot
      if (ask === undefined || root === undefined) throw new ToolError(NO_PROFILE_CHANGE_MESSAGE)
      const run = context.profileSet ?? appProfileSet
      // Loaded here, not with this module: the IPC handlers' module graph stays out of every Session's canvas.
      const chain = await import('../ipc/profile-edit')
      const now = await chain.readProfileField(run, root, field)
      if (now.value === value) return `Already set: ${field} = ${shownValue(value)}; nothing to propose.`
      // A value the schema refuses never reaches the card: the owner sees only a change Accept can write.
      const problem = await chain.checkProfileField(run, root, field, value)
      if (problem !== null) throw new ToolError(`Not proposed: ${problem}; nothing written.`)
      const answer = await askOwner(ask, { field, current: now.value, proposed: value, reason }, signal)
      if (answer === 'decline') return PROFILE_CHANGE_DECLINED
      if (answer === 'cancelled') return PROFILE_CHANGE_NO_ANSWER
      if (answer !== 'accept') throw new ToolError(NO_PROFILE_CHANGE_MESSAGE)
      // One try, with the fingerprint of the read the card showed: a value the owner did not see is never written over.
      const written = await chain.writeProfileField(run, root, field, value, now.fingerprint)
      if (written.status === 'conflict') throw new ToolError(PROFILE_CHANGE_CONFLICT)
      if (written.status === 'busy') throw new ToolError(PROFILE_CHANGE_BUSY)
      if (written.status === 'invalid') throw new ToolError(`The Profile refused the value: ${written.reason}; nothing written.`)
      return `Written: ${field} = ${shownValue(value)}`
    },
```

- Что делает: шаги п. 3 Ticket-а по порядку: поле из `PROFILE_PROPOSABLE_FIELDS`; Product Session и контекст без
  asker-а — отказ; `--read`; равное значение — «Already set»; `--check`; вопрос владельцу; на `accept` — `--set` с
  `--expect` fingerprint-а из того же `--read`. Карточка получает `current` из `--read`, не из слов агента.
- Почему здесь: Ticket, п. 3, и spec, D2–D4 и «Решено при нарезке» (проверка до карточки, без повтора записи).
  Модуль `../ipc/profile-edit` грузится при первом вызове: при загрузке он создаёт handler-ы IPC
  (`export default profileEditHandlers()`), а canvas-server импортирует каждая Session. Почему это важно для Session —
  вывод из кода, в Ticket-е не записан.
- Без него: агент получил бы карточку на значение, которое schema не пропустит, или запись поверх значения, которое
  владелец не видел.
- Требование: [Что делаем, п. 3](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: сравнение «Already set» — строгое `===`; значение-объект в файле, набранное руками, всегда
  считается другим и даст карточку.

## 5. Ожидание кончается по таймеру или по отмене вызова

Code: `src/main/mcp/canvas-server.ts:176-198` · key lines: 182, 185, 186, 192, 193

```ts
/**
 * The asker's answer, or `cancelled` once the wait ends, whether the asker heeds its signal or not: after
 * PROFILE_PROPOSE_WAIT_MS, or when the agent's call is cancelled (`call`, the MCP call's signal). An answer that
 * comes as the wait ends is no answer either: no agent waits for its write any more.
 */
async function askOwner(ask: ProfileChangeAsker, proposal: ProfileChangeProposal, call?: AbortSignal): Promise<Awaited<ReturnType<ProfileChangeAsker>>> {
  if (call?.aborted === true) return 'cancelled'
  const controller = new AbortController()
  const stop = (): void => controller.abort()
  const timer = setTimeout(stop, PROFILE_PROPOSE_WAIT_MS)
  call?.addEventListener('abort', stop, { once: true })
  const stopped = new Promise<'cancelled'>((resolve) => controller.signal.addEventListener('abort', () => resolve('cancelled'), { once: true }))
  try {
    const asked = ask(proposal, controller.signal)
    // A rejection after the wait ended has no one to read it.
    asked.catch(() => undefined)
    const answer = await Promise.race([asked, stopped])
    return controller.signal.aborted ? 'cancelled' : answer
  } finally {
    clearTimeout(timer)
    call?.removeEventListener('abort', stop)
  }
}
```

- Что делает: сигнал asker-а срабатывает через `PROFILE_PROPOSE_WAIT_MS` (= `CONFIRM_WAIT_MS`, 10 минут) или при
  отмене вызова агентом. В этот момент handler сам отвечает `cancelled`, даже если asker сигнал не слушает. Ответ,
  пришедший вместе с концом ожидания (Accept и отмена в один момент), тоже считается `cancelled`.
- Почему здесь: Ticket, п. 3.6 — asker с сигналом на 10 минут, как `CONFIRM_WAIT_MS`. Гонка с таймером, отмена вызова
  и проверка `aborted` — по ревью раунда 1, в Ticket-е не записаны.
- Без него: asker, который не слушает сигнал, держал бы вызов tool-а бесконечно, а поздний Accept записал бы поле,
  когда агент уже не ждёт ответа.
- Требование: [Что делаем, п. 3](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: карточку, оставшуюся после конца ожидания, убирает asker Ticket-а 03 по сигналу; здесь это
  не проверяется. Mutant-ы: гонка без таймера (`await asked`) — красный test asker-а, который не отвечает никогда; без
  проверки `aborted` — красный test «Accept и отмена в один момент».

## 6. Отмена вызова доходит до handler-а

Code: `src/main/mcp/canvas-server.ts:436-440` · key lines: 439

```ts
  return {
    name: CANVAS_SERVER_NAME,
    version: '1.0.0',
    tools: CANVAS_TOOL_NAMES.map((name) => ({ name, description: canvasToolDescriptions[name], shape: canvasToolShapes[name] as z.ZodRawShape, call: (args: unknown, extra?: McpCallExtra) => call(name, args, extra?.signal) })),
  }
```

- Что делает: передаёт `extra.signal` вызова MCP в `canvasToolCaller`, а тот — в handler.
- Почему здесь: ревью раунда 1: без сигнала отменённый вызов оставлял карточку открытой до 10 минут.
- Без него: агент прервал вызов, а владелец ещё видит карточку и может нажать Accept впустую.
- Требование: [Что делаем, п. 3](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: signal даёт server по HTTP (Codex). У Claude Code canvas идёт через обёртку `tool()` Agent
  SDK (`src/main/vendors/claude/mcp.ts:298`), и она signal пока не передаёт: файл вне «Где в коде».

## 7. Цепочка `profile-set` для одного поля

Code: `src/main/ipc/profile-edit.ts:184-193` · key lines: 185, 187, 188, 189

```ts
export async function writeProfileField(run: ProfileSetRunner, root: string, field: string, value: unknown, expected: string): Promise<ProfileFieldWrite> {
  const set = await runOrTooOld(run, ['-C', root, '--field', field, '--expect', expected, '--set', '-'], JSON.stringify({ [field]: value }))
  if (set === null) return { status: 'invalid', reason: PROFILE_SET_TOO_OLD }
  if (set.code === PROFILE_SET_CONFLICT) return { status: 'conflict' }
  if (set.code === PROFILE_SET_BUSY) return { status: 'busy' }
  if (set.code === 1) return { status: 'invalid', reason: problemsOf(set) }
  if (set.code !== 0) throw failure(set, '--set')
  const warning = jsonOf(set.stdout)?.warning
  return { status: 'written', warning: typeof warning === 'string' ? warning : null }
}
```

- Что делает: `--set` одного поля с `--expect`; коды выхода 5 и 6 — конфликт и занятость, 1 — отказ schema с
  полем и причиной. Рядом `readProfileField` (`--read`) и `checkProfileField` (`--check -`), тот же runner и
  `runOrTooOld`, что у Allow in Project.
- Почему здесь: Ticket, п. 4 — функция рядом с Allow in Project, теми же кодами выхода.
- Без него: handler повторял бы разбор ответов `profile-set`, и тексты формы и tool-а разошлись бы.
- Требование: [Что делаем, п. 4](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: занятость и отказ schema при записи проверены stub-ом runner-а; настоящий `profile-set`
  их в test-е не даёт.

## 8. Корень Project-а и asker в контексте Session-а

Code: `src/main/mcp/canvas-server.ts:653-656` · key lines: 654, 655

```ts
    // The Project's root, where profile_propose writes; a Product Session gets no asker, and the tool refuses.
    projectRoot: project.path,
    ...(request.profileChange === undefined || request.kind === 'product' ? {} : { profileChange: request.profileChange }),
    ...(deps.profileSet === undefined ? {} : { profileSet: deps.profileSet }),
```

- Что делает: `sessionCanvas` кладёт в контекст корень Project-а, найденного по `cwd` Session-а, и asker из
  `CanvasRequest`, кроме Product Session.
- Почему здесь: Ticket, п. 2 — `profileChange?` в `CanvasRequest` и контексте, контекст получает корень Project-а.
- Без него: tool не знал бы, чей Profile писать, либо брал бы Project из аргумента.
- Требование: [Что делаем, п. 2](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: ни один Vendor-драйвер пока не передаёт asker — это Ticket-ы 03 и 04; до них tool в
  приложении всегда отказывает.

## 9. Что сознательно не меняли

- Vendor-драйверы и `PermissionCard` — вне «Где в коде».
- `src/shared/agent/continue-plan.ts` вне «Где в коде», но изменён одной строкой: `WORFY_CANVAS_TOOLS` — `Record` по
  всем именам tool-ов, и без `profile_propose: true` typecheck красный.
- `src/main/mcp/agent-instructions.md` вне «Где в коде», но получил раздел Profile по ревью раунда 1: заголовок
  `src/shared/canvas/tools.ts` велит менять инструкции вместе с tool-ами.
- В `test/contract/canvas-tools.test.ts` одна узкая правка: точный список имён tool-ов получил `profile_propose`.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` — раунд 1: exit 1 до правки (15 красных),
  exit 0 после. Раунд 2: на коде раунда 1 exit 1 (2 из 19 красные), после правки exit 0 (19 зелёных).
- Все test-ы модулей, которые импортируют тронутые файлы (37 файлов, раунд 2) — exit 0.
- Mutant-ы раунда 1: `current` из аргументов, без `--check` до карточки, без `.strict()`, свежий `--read` при Accept —
  все красные. Раунда 2: гонка без таймера, без проверки `aborted`, signal не передан в `canvasServer`, без проверки
  Product в handler-е — все красные.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему Accept не читает Profile заново перед записью?
   - Ответ: запись идёт с `--expect` fingerprint-а того `--read`, что дал карточке `current`; изменение, которого
     владелец не видел, даёт конфликт, а не запись поверх.
   - Строки: `src/main/mcp/canvas-server.ts:393`, `src/main/mcp/canvas-server.ts:403`
2. Asker Ticket-а 03 забыл слушать сигнал. Что получит агент через 10 минут, и запишется ли поле, если владелец потом
   нажмёт Accept?
   - Ответ: «No answer…» — гонка с таймером кончает ожидание сама; поздний Accept уже никто не ждёт, и записи нет.
   - Строки: `src/main/mcp/canvas-server.ts:192`, `src/main/mcp/canvas-server.ts:193`
3. Почему Product Session отказывает, даже если driver по ошибке передаст ей asker?
   - Ответ: `sessionCanvas` не кладёт asker для `kind: 'product'`, и handler сам не берёт его при `product === true`.
   - Строки: `src/main/mcp/canvas-server.ts:387`, `src/main/mcp/canvas-server.ts:655`
