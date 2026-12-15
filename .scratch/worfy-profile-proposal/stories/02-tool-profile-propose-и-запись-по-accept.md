# Code story — worfy-profile-proposal 02: Tool `profile_propose` на `worfy-canvas` и запись поля по Accept в main

Kind: pr · Epic: worfy-profile-proposal · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

У агента Project Session не было способа предложить изменение Profile. Hook guard закрывает агенту `profile-set` полей
условия merge, и владелец сам шёл в терминал. Ticket даёт server-у `worfy-canvas` tool `profile_propose`: агент
называет поле, значение и причину, а запись делает main после клика владельца Accept. Карточку и asker поверх
PermissionGate строят Ticket-ы 03–05; здесь tool без asker-а только отказывает.

- Требование: [Что происходит](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-происходит)

## 2. Форма tool-а: без Project-а

Code: `src/shared/canvas/tools.ts:125-129` · key lines: 126, 128

```ts
  profile_propose: {
    field: z.string(),
    value: z.string().nullable(),
    reason: z.string().trim().min(1).max(PROFILE_PROPOSE_REASON_MAX),
  },
```

- Что делает: три аргумента. `field` — любая строка: список полей проверяет handler, чтобы отказ назвал этот список.
  `reason` — непустой, не длиннее 500 знаков. `value` null удаляет поле.
- Почему здесь: Ticket, п. 1 «Что делаем», задаёт форму и предел причины; файл назван в «Где в коде».
- Без него: tool-а нет в списке server-а, и агенту нечем предложить.
- Требование: [Что делаем, п. 1](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: длина `value` не ограничена формой; длинное значение отвергнет `--check` или увидит
  владелец в карточке.

## 3. Лишний аргумент отвергается, а не отбрасывается

Code: `src/shared/canvas/tools.ts:142-148` · key lines: 142, 147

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
- Риски и пробелы test-ов: SDK Claude Code сам разбирает аргументы по той же форме до вызова; отбрасывает ли он
  лишний ключ раньше нашего разбора — не проверено. Project при этом всё равно берётся из контекста.

## 4. Handler: проверки до карточки, запись по fingerprint

Code: `src/main/mcp/canvas-server.ts:374-398` · key lines: 376, 377, 383, 387, 388, 393

```ts
    profile_propose: async (args) => {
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
      const answer = await askOwner(ask, { field, current: now.value, proposed: value, reason })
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
  считается другим и даст карточку. Mutant-ы: `current` из аргументов, пропуск `--check`, свежий `--read` вместо
  fingerprint-а карточки — каждый красит contract test.

## 5. Ожидание не дольше 10 минут

Code: `src/main/mcp/canvas-server.ts:176-189` · key lines: 179, 180, 185

```ts
/** The asker's answer, or `cancelled` once PROFILE_PROPOSE_WAIT_MS has passed, whether the asker heeds its signal or not. */
async function askOwner(ask: ProfileChangeAsker, proposal: ProfileChangeProposal): Promise<Awaited<ReturnType<ProfileChangeAsker>>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROFILE_PROPOSE_WAIT_MS)
  const timedOut = new Promise<'cancelled'>((resolve) => controller.signal.addEventListener('abort', () => resolve('cancelled'), { once: true }))
  try {
    const asked = ask(proposal, controller.signal)
    // A rejection after the wait ended has no one to read it.
    asked.catch(() => undefined)
    return await Promise.race([asked, timedOut])
  } finally {
    clearTimeout(timer)
  }
}
```

- Что делает: даёт asker-у сигнал, который срабатывает через `PROFILE_PROPOSE_WAIT_MS` (= `CONFIRM_WAIT_MS`, 10 минут),
  и сам отвечает `cancelled` в этот момент, даже если asker сигнал не слушает.
- Почему здесь: Ticket, п. 3.6 — asker с сигналом на 10 минут, как `CONFIRM_WAIT_MS`. Гонка с таймером — решение
  этого PR, в Ticket-е не записано: вызов tool-а не должен висеть дольше обещанного агенту.
- Без него: asker, который не слушает сигнал, держал бы вызов tool-а бесконечно.
- Требование: [Что делаем, п. 3](../issues/02-tool-profile-propose-и-запись-по-accept.md#что-делаем)
- Риски и пробелы test-ов: карточку, оставшуюся после 10 минут, убирает asker Ticket-а 03 по сигналу; здесь это не
  проверяется. Test с fake timers проверяет, что сигнал срабатывает ровно на 10-й минуте.

## 6. Цепочка `profile-set` для одного поля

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

## 7. Корень Project-а и asker в контексте Session-а

Code: `src/main/mcp/canvas-server.ts:643-646` · key lines: 644, 645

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

## 8. Что сознательно не меняли

- Vendor-драйверы, `PermissionCard` и инструкции агента `src/main/mcp/agent-instructions.md` (список tool-ов в
  разделе Canvas) — вне «Где в коде».
- `src/shared/agent/continue-plan.ts` вне «Где в коде», но изменён одной строкой: `WORFY_CANVAS_TOOLS` — `Record` по
  всем именам tool-ов, и без `profile_propose: true` typecheck красный.
- В `test/contract/canvas-tools.test.ts` одна узкая правка: точный список имён tool-ов получил `profile_propose`.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` — exit 1 до правки (15 красных), exit 0
  после (15 зелёных).
- Все test-ы модулей, которые импортируют тронутые файлы (37 файлов): exit 0, кроме
  `test/contract/profile-move.test.ts` — один test watcher-а файлов упал по timeout-у ожидания; код move этот PR не
  трогает.
- Mutant-ы: `current` из аргументов — 1 test красный; без `--check` до карточки — 2; без `.strict()` — 1; свежий
  `--read` вместо fingerprint-а карточки — 2.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему Accept не читает Profile заново перед записью?
   - Ответ: запись идёт с `--expect` fingerprint-а того `--read`, что дал карточке `current`; изменение, которого
     владелец не видел, даёт конфликт, а не запись поверх.
   - Строки: `src/main/mcp/canvas-server.ts:383`, `src/main/mcp/canvas-server.ts:393`
2. Что получит агент, если предложит `workflow.ci` = `nightly`, и увидит ли владелец карточку?
   - Ответ: отказ `Not proposed: …` с причиной schema; asker не зовётся, карточки нет.
   - Строки: `src/main/mcp/canvas-server.ts:386`, `src/main/mcp/canvas-server.ts:387`
3. Почему Product Session отказывает, даже если driver по ошибке передаст ей asker?
   - Ответ: `sessionCanvas` не кладёт asker для `kind: 'product'`, и handler сам не берёт его при `product === true`.
   - Строки: `src/main/mcp/canvas-server.ts:377`, `src/main/mcp/canvas-server.ts:645`
