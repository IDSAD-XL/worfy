# Code story — worfy-limits-ledger 11: Строки перед потерей cache

Kind: pr · Epic: worfy-limits-ledger · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Picker модели не говорил, что смена модели перечитает весь разговор; поле ввода не говорило, что prompt cache остыл
после простоя; строка Auto-continue не называла цену продолжения. `options.hooks` ставил только `toolUseHooks`, хотя SDK
0.3.322 сообщает о cache в hook-ах `SessionStart` (source `resume`) и `PostModelSwitch`.

- Требование: [Что происходит](../issues/11-строки-перед-потерей-cache.md#что-происходит)

## 2. Hook-и cache отвечают пустым ответом и только сообщают

Code: `src/main/vendors/claude/options.ts:564-575` · key lines: 567, 568, 572, 574

```ts
export function cacheHooks(observe: (facts: SessionCacheFacts) => void): NonNullable<Options['hooks']> {
  const tell = (input: HookInput): Promise<Record<string, never>> => {
    try {
      const facts = cacheFactsOf(input)
      if (facts !== null) observe(facts)
    } catch (error) {
      console.warn(`[claude] the ${input.hook_event_name} hook could not tell the prompt cache`, error)
    }
    return Promise.resolve({})
  }
  return { SessionStart: [{ hooks: [tell] }], PostModelSwitch: [{ hooks: [tell] }] }
}
```

- Что делает: один callback на оба hook-а. `cacheFactsOf` переводит вход SDK в событие worfy `cache` (контекст,
  тёплый ли cache, время с последнего ответа, жизнь cache, новая модель); `SessionStart`, который не resume, ничего не
  даёт. Ответ всегда `{}`: ни решения, ни вывода, и ошибка наблюдателя ловится, а не роняет Session.
- Почему здесь: файл и место «рядом с `toolUseHooks`» названы в Ticket-е; там же записано, что `PreModelSwitch` не
  ставится (его `ask` в Session без человека отменяет смену) и что `estimated_cache_write_usd` не показывается.
- Без него: renderer не узнал бы, что Session после resume уже без cache или что модель сменилась, и строка опиралась
  бы только на время последнего ответа.
- Требование: [Что строить](../issues/11-строки-перед-потерей-cache.md#что-строить)
- Риски и пробелы test-ов: поля hook-ов проверены по `sdk.d.ts` закреплённой версии (`test/contract/sdk-compat.test.ts`)
  и по вызову callback-а в unit test-е; живой Claude Code с этими hook-ами локально не запускался (без моделей).

## 3. Hook-и добавляются к `toolUseHooks`, а не вместо

Code: `src/main/vendors/claude/options.ts:920-925` · key lines: 922, 923, 925

```ts
  // The cache hooks go next to the PreToolUse hook, never in its place (worfy-limits-ledger ticket 11).
  const hooks = {
    ...(input.toolUse !== undefined || guard !== undefined ? toolUseHooks(input.toolUse, guard) : {}),
    ...(input.cache !== undefined ? cacheHooks(input.cache) : {}),
  }
  if (Object.keys(hooks).length > 0) options.hooks = hooks
```

- Что делает: ключи обоих наборов сливаются (`PreToolUse` от `toolUseHooks`, `SessionStart` и `PostModelSwitch` от
  `cacheHooks`); без наблюдателя и без guard-а `options.hooks` не ставится вовсе, как раньше.
- Почему здесь: Ticket требует «добавляются к `toolUseHooks`, а не вместо»; глубина ревью `high` записана именно ради
  того, чтобы guard Product Session остался.
- Без него: присваивание одного набора поверх другого убрало бы либо guard записи Product Session, либо hook-и cache.
- Требование: [Готово, когда](../issues/11-строки-перед-потерей-cache.md#готово-когда)
- Риски и пробелы test-ов: contract test проверяет, что options с наблюдателем и guard-ом держат все три ключа; что
  наблюдатель передаёт каждая Session Claude Code, проверено через драйвер (`session.ts`), не через e2e.

## 4. Канал `ledger.cache`: последний ответ Session и новый старт

Code: `src/main/usage/service.ts:372-393` · key lines: 373, 374, 385, 386, 391

```ts
    const own = bySession.get(session) ?? []
    const lastRecord = own.at(-1)
    const writer = own.findLast((record) => record.write5m + record.write1h > 0)
    // shortcut: a Session begun before the window (or the week) read has its first response there taken for its start;
    // the latest Session is taken, which as a rule began inside it. Redo when the readers tell a transcript's first line.
    const latest = (ids: Iterable<string>): UsageRecord[] | undefined => {
      let found: UsageRecord[] | undefined
      for (const id of ids) {
        const list = bySession.get(id)
        if (list?.[0] !== undefined && (found?.[0] === undefined || list[0].ts > found[0].ts)) found = list
      }
      return found
    }
    const orchestrator = latest(canvas.filter((each) => each.orchestrator).map((each) => each.id))
    const start = orchestrator ?? latest(bySession.keys())
    const newStart = start === undefined ? null : newStartEstimate(start)
    return {
      projectId,
      calibration: calibrationOf(estimate, unreadable),
      last: lastRecord === undefined ? null : { at: lastRecord.ts, model: lastRecord.model, lifetime: writer === undefined ? '5m' : lifetimeOf(writer), context: contextOf(lastRecord) },
      newStart: newStart === null ? null : { ...newStart, orchestrator: orchestrator !== undefined },
    }
```

- Что делает: из транскриптов Project-а за окно Limits (без окна — за неделю) берёт последний ответ этой Session, жизнь
  cache её последней записи (5 min или 1 h) и оценку нового старта — первый ответ последней Session Orchestrator-а,
  иначе последней Session Project-а. Рядом отдаётся `k` текущего окна; калибровка вынесена из `read` в общий
  `calibrate`, правила Ticket-а 07 не менялись.
- Почему здесь: Ticket говорит, что renderer считает строки сам «по коэффициенту из канала учёта», а оценку нового
  старта берёт из Ticket-а 04; отдельный канал вместо расширения `ledger.read` — выбор реализации, чтобы `LedgerView`
  соседних Ticket-ов 08–10 не менялся; в Ticket-е он не записан.
- Без него: строка после перезапуска окна не знала бы времени последнего ответа и жизни cache, а кнопка «New Orchestrator
  Session» — с чего начнётся новая Session.
- Требование: [Что строить](../issues/11-строки-перед-потерей-cache.md#что-строить)
- Риски и пробелы test-ов: `shortcut:` — Session, начатая до прочитанного окна, считается начатой с первого ответа в
  нём; берётся последняя Session, которая обычно начата внутри окна. Что ответ Subagent-а после последнего ответа
  Session не становится её «последним», держит contract test с таким ответом в fixture.

## 5. Состояние cache в renderer-е

Code: `src/renderer/session/cache-lines.ts:243-257` · key lines: 245, 247, 253, 254

```ts
  const hook = log?.cache ?? null
  const last = facts?.last ?? null
  const lastAt = Math.max(resultAt ?? -Infinity, last?.at ?? -Infinity, hook?.source === 'resume' && hook.sinceLastResponseMs !== null && hook.at !== undefined ? hook.at - hook.sinceLastResponseMs : -Infinity)
  // A hook since the last response knows the context the next request sends better than the meter's last reading.
  const context = hook?.contextTokens ?? log?.context?.totalTokens ?? last?.context ?? null
  return {
    context,
    model: (hook?.source === 'model-switch' ? hook.model : null) ?? initModel ?? last?.model ?? log?.settings?.model ?? null,
    lastAt: Number.isFinite(lastAt) ? lastAt : null,
    // The lifetime a hook named outlives the response after it (the store's cacheLifetime); unknown stays unknown.
    lifetime: hook?.lifetime ?? log?.cacheLifetime ?? last?.lifetime ?? null,
    claude: vendor === 'claude',
    switched: hook?.source === 'model-switch',
    expiredOnResume: hook?.source === 'resume' && hook.warm === false,
  }
```

- Что делает: сводит три источника: событие hook-а (store держит его вне транскрипта до следующего `result`), событие
  `context` и последний ответ из канала учёта. Время последнего ответа — самое позднее из трёх, контекст — сначала от
  hook-а. Жизнь cache — от hook-а, затем та, что hook назвал раньше (store хранит её и после `result`), затем от
  последней записи в учёте; иначе она не известна (`null`). `claude` — Session ведёт Claude Code: Vendor берётся из
  вида Orchestrator-а или Session Node, вид без Vendor-а — Claude Code.
- Почему здесь: Ticket берёт контекст из события `context` (`src/shared/agent/events.ts:140`) и говорит, что hook-и
  «уточняют причину и контекст». Vendor и неизвестная жизнь cache — из review первого круга: у Codex доли недели Claude
  нет, а жизнь `5m` по умолчанию давала «Not cached any more» через 5 минут при cache на час.
- Без него: после смены модели строка показывала бы контекст прошлого замера, после resume не знала бы, что cache уже
  остыл, а Session на Codex получала бы цену и жизнь cache Claude.
- Требование: [Что строить](../issues/11-строки-перед-потерей-cache.md#что-строить)
- Риски и пробелы test-ов: оба hook-а в unit test-е подаются событием в store; что SDK действительно зовёт `SessionStart`
  с source `resume` у resumed Session, проверено только по типам `sdk.d.ts`. Session, вид которой окно не знает,
  считается Session Claude Code.

## 6. Причина строки и строка picker-а

Code: `src/renderer/session/cache-lines.ts:91-135` · key lines: 92, 97, 106, 108, 125, 134

```ts
export function coldAt(state: CacheState): number | null {
  return !state.claude || state.lastAt === null || state.lifetime === null ? null : state.lastAt + CACHE_LIFETIME_MS[state.lifetime]
}

/** Why the next message re-reads the context at `now`: a model switch, a pause longer than the cache lives; null: it does not. */
export function causeAt(state: CacheState, now: number): CacheCause | null {
  if (!state.claude || state.context === null) return null
  if (state.switched) return 'model-switch'
  if (state.expiredOnResume) return 'idle'
  const cold = coldAt(state)
  return cold !== null && now > cold ? 'idle' : null
}

/** The line of a model switch in the picker's list: the tokens and the share of the week a switch to `label` re-reads. */
export function switchLine(state: CacheState, facts: CacheFacts, target: { label: string; model: string }): { title: string; detail: string } | null {
  if (!state.claude || state.context === null || runsOn(state, target.model)) return null
  const { reread } = rereadEstimate({ context: state.context, model: pricedModel(target.model), lifetime: state.lifetime ?? '5m', current: pricedModel(state.model) })
  const share = state.lifetime === null ? null : shareOf(facts, reread)
  return {
    title: `Switching to ${target.label} re-reads ${tokensText(state.context)} tokens of this conversation${weekPart(share)}`,
    detail: share === null ? tokensText(state.context) : `${tokensText(state.context)} · ${shareText(share)}`,
  }
}

/** A family alias of the model picker (`opus`, `sonnet`, `haiku`), with or without a `[…]` suffix. */
const FAMILY_ALIAS = /^(?:opus|sonnet|haiku)$/iu

/**
 * The model a name runs, as far as the window knows it: the name without its `[…]` suffix; a family alias is the
 * current model of its family in the price table (the model the alias takes now, as the weights already assume). A full
 * name is never mapped to another: a model missing from the table (claude-sonnet-4-5) stays itself.
 */
function runningModel(model: string): string {
  const bare = model.replace(/\[[^\]]*\]$/u, '').trim()
  return FAMILY_ALIAS.test(bare) ? pricedModel(bare) : bare
}

/**
 * The Session runs on `model` already (worfy-limits-ledger ticket 11, rounds 2 and 3): so the picker's default setting
 * (`model` null) puts no switch line under the alias row of the model it runs, while a switch between two models of
 * one family (claude-sonnet-4-5 to `sonnet`) keeps its line.
 */
function runsOn(state: CacheState, model: string): boolean {
  return state.model !== null && (state.model === model || runningModel(state.model) === runningModel(model))
}
```

- Что делает: строка над полем ввода появляется, когда модель сменилась и ещё не ответила, когда hook resume сказал,
  что cache остыл, или когда с последнего ответа прошло больше известной жизни cache. В picker-е каждая модель, на
  которой Session не работает, получает token-ы и долю недели по `rereadEstimate` Ticket-а 04; без оценки `k` или без
  известной жизни cache — только token-ы. Строка над полем ввода и строка Auto-continue считают так же (`idleLine`,
  `continueLine`). У Session не на Claude Code нет ни одной строки.
- Почему здесь: тексты строк и правило «без оценки — только token-ы» записаны в Ticket-е; файлы `Pickers.tsx`,
  `MessageInput.tsx`, `ContinueCountdown.tsx` названы в нём. Сравнение с работающей моделью (`runsOn`) — из review
  первого круга: при настройке по умолчанию строка вставала под моделью, на которой Session уже работает. Сравнение
  по имени, а не по модели прайса, — из review второго круга: модель не из таблицы (claude-sonnet-4-5) брала модель
  прайса своего семейства, и смена на `sonnet` теряла строку.
- Без него: picker, поле ввода и Auto-continue считали бы цену трижды по-разному, а строка обещала бы перечитывание
  при «смене» на ту же модель.
- Требование: [Что строить](../issues/11-строки-перед-потерей-cache.md#что-строить)
- Риски и пробелы test-ов: alias семейства (`opus`, `sonnet`, `haiku`) считается текущей моделью семейства в таблице
  цен — какую модель alias берёт на самом деле, окно не знает; при устаревшей таблице строка под alias-ом может
  пропасть. У «Default model» строки нет — окно не знает, какая это модель.

## 7. Учёт спрашивается заново после каждого ответа

Code: `src/renderer/session/cache-lines.ts:209-228` · key lines: 213, 215, 220, 226

```ts
export function useCacheFacts(sessionProject: string | null, sessionId: string | null): CacheFacts {
  useEffect(ensureAgentEvents, [])
  // A Session of another Vendor has no line, so the ledger is never asked for it.
  const { vendor } = useSessionProject(sessionId)
  const projectId = vendor === 'claude' ? sessionProject : null
  const [found, setFound] = useState<{ key: string; facts: CacheFacts } | null>(null)
  const resultAt = useSessionLogs((store) => (sessionId === null ? null : (store.logs[sessionId]?.resultAt ?? null)))
  const key = projectId === null || sessionId === null ? null : `${projectId}\0${sessionId}`
  useEffect(() => {
    if (projectId === null || sessionId === null) return
    let active = true
    void readFacts(projectId, sessionId, resultAt).then((facts) => {
      if (active) setFound({ key: `${projectId}\0${sessionId}`, facts })
    })
    return () => {
      active = false
    }
  }, [projectId, sessionId, resultAt])
  return found !== null && found.key === key ? found.facts : null
}
```

- Что делает: store отмечает время каждого живого `result` (`resultAt`); по нему `ledger.cache` спрашивается снова, а
  прежний ответ служит, пока не пришёл новый. Ответ на старый запрос после нового отбрасывается флагом `active`. Для
  Session другого Vendor-а учёт не спрашивается вовсе: строк у неё нет.
- Почему здесь: из review первого круга — новая Session (`last: null`) иначе не узнавала свой последний ответ и жизнь
  cache до перезапуска окна.
- Без него: новая Session никогда не показала бы строку по часам (жизнь cache не известна), а Session, у которой учёт
  ответил давно, считала бы по старой записи.
- Требование: [Что строить](../issues/11-строки-перед-потерей-cache.md#что-строить)
- Риски и пробелы test-ов: что Claude Code пишет строку ответа в транскрипт раньше, чем приходит `result`, не
  проверено; если позже, новый ответ учёт увидит только на следующем `result`.

## 8. Что сознательно не меняли

- `PreModelSwitch` не ставится, `estimated_cache_write_usd` дальше hook-а не идёт — так записано в Ticket-е.
- Строки ничего не блокируют: отправка сообщения, смена модели и Auto-continue идут как раньше, без вопроса и диалога
  (решение владельца, Q4 (а)).
- `ledger.read`, `LedgerView` и правила учёта Ticket-а 07 не менялись.
- Session на Codex не получает и долю чтения из cache, которую spec даёт Codex: в этом Ticket-е у неё просто нет строк.

## 9. Как проверено

- Новые и дополненные test-ы на старом коде — 19 красных, exit 1; после — exit 0.
- Второй круг: 7 файлов test-ов Ticket-а — 113 test-ов, exit 0; unit и contract test-ы затронутых модулей (83 файла,
  2169 test-ов) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0; gate fast — exit 0, `[gate] green (fast)`.
- Mutant-ы второго круга, все красные: Vendor не читается (3 test-а), нет сравнения с работающей моделью (1), жизнь
  cache не держится после `result` (1), учёт не спрашивается заново (1), неизвестная жизнь — `5m` (2), фильтр Subagent-а
  в `cache` снят (1).
- Третий круг: 7 файлов test-ов Ticket-а — 115 test-ов, exit 0; unit и contract test-ы затронутых модулей (82 файла,
  2151 test) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0; gate fast — exit 0 (с `pipefail`), `[gate] green
  (fast)`. Mutant-ы, все красные: сравнение по модели прайса, как во втором круге (1 test), alias не сводится к модели
  (1), учёт спрашивается для Codex (2).
- e2e `test/e2e/context-meter.spec.ts` (строка в picker-е модели у fake Session) локально не запускался — вердикт CI.

## Проверить себя

1. Почему hook-и cache всегда отвечают `{}`, даже если наблюдатель бросил ошибку?
   - Ответ: hook не должен менять ход Session: пустой ответ — это «продолжай как без hook-а», а ошибка наблюдателя
     ловится и пишется в лог, а не уходит в SDK.
   - Строки: `src/main/vendors/claude/options.ts:568`, `src/main/vendors/claude/options.ts:572`
2. Session на Codex простояла 20 минут после ответа на 210K token-ов. Что покажет поле ввода и почему?
   - Ответ: ничего: `claude` ложно, и `causeAt` не даёт причины — вес, жизнь cache и `k` здесь Claude, у Codex они не те.
   - Строки: `src/renderer/session/cache-lines.ts:97`, `src/renderer/session/cache-lines.ts:254`
3. PostModelSwitch назвал cache на час, потом пришёл ответ. Скажет ли строка «Not cached any more» через 6 минут?
   - Ответ: нет: событие hook-а уходит с `result`, но названная жизнь остаётся в store (`cacheLifetime`) и берётся раньше
     учёта, поэтому cache остынет только через час.
   - Строки: `src/renderer/session/cache-lines.ts:253`, `src/renderer/session/cache-lines.ts:92`

## 10. Что нашёл review и что осталось

> VERIFIED
> Consider:
> - `src/renderer/session/cache-lines.ts:125`: a full model name without a date now equals only itself; with the default setting and no init event the running model comes from the ledger's dated id (`src/main/usage/service.ts:391`), so a picker row with the undated name (`claude-haiku-4-5`) gets a switch line under the model the Session runs (low; the same for haiku 4.5 in round 2; the real SDK model list is unknown).
> Noted:
> - `test/unit/pickers-captions.test.tsx`: the `[1m]` suffix strip in `runningModel` (`cache-lines.ts:124`) has no test; `const bare = model` survives 27/27 — init `claude-opus-5-5[1m]` (fixture `test/contract/agent-controls.test.ts:444`) with the default setting would put a line under `opus` (low).
> Dismissed: none.
> Checked: the round-2 med is fixed — `runsOn` compares names through `runningModel` (`cache-lines.ts:123-135`); restoring the `pricedModel` comparison fails «claude-sonnet-4-5 to `sonnet` or claude-sonnet-5-5 keeps the line»; a Codex Session never asks `ledger.cache` (`:212-213`, 2 tests fail without it); alias resolution held by the default-setting test. Probe of edge names: `[1m]` variants, dated haiku → `haiku`, opus-4-8 → `opus`, null → `opus`, unknown aliases — none puts a line under the running model or hides a real switch. 13 test files 374/374 (with usage-cache-loss and usage-service after the rebase on ticket 09); typecheck, eslint exit 0; 4 mutants, 3 caught.
> Review depth: medium — narrow round 3 (high ticket)
> Review tokens: 77710

Code: `src/renderer/session/cache-lines.ts:125-125` · key lines: 125

```ts
  return FAMILY_ALIAS.test(bare) ? pricedModel(bare) : bare
```

Code: `src/main/usage/service.ts:391-391` · key lines: 391

```ts
      last: lastRecord === undefined ? null : { at: lastRecord.ts, model: lastRecord.model, lifetime: writer === undefined ? '5m' : lifetimeOf(writer), context: contextOf(lastRecord) },
```

Code: `test/contract/agent-controls.test.ts:444-444` · key lines: 444

```ts
    expect(h.ofType('init').at(-1)).toMatchObject({ model: 'claude-opus-5-5[1m]' })
```
