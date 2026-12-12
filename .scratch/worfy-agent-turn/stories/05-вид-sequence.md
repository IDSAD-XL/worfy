# Code story — worfy-agent-turn 05: Вид Sequence в Session view и в view Subagent-а

Kind: pr · Epic: worfy-agent-turn · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Session view показывала ход только плоским Transcript: вызов tool — строка с галочкой или ошибкой. Модель старого хода
(Ticket 04) и общее окно строк (Ticket 03) уже были в `main`, но ни один вид их не рисовал: нельзя было увидеть, кто
что вызвал, что шло параллельно и где ушло время.

- Требование: [Что происходит](../issues/05-вид-sequence.md#что-происходит)

## 2. Ход выбирается по сообщениям человека из событий Transcript

Code: `src/renderer/agent-turn/SequenceView.tsx:62-72` · key lines: 64, 69, 72

```tsx
export function SequenceView({ events, earlier, session, awaitsFile = false, vendor, onShowInTranscript }: SequenceViewProps) {
  const turns = useMemo(() => agentTurns(events, vendor === undefined ? {} : { vendor }), [events, vendor])
  const prompts = useMemo(() => turns.filter((turn) => turn.prompt !== null && turn.start !== null), [turns])
  // The turn picked by its start — or, with `before`, the one before it, once «Load earlier» brought it; null: the
  // last one, which a new message moves on.
  const [picked, setPicked] = useState<{ at: number; before: boolean } | null>(null)
  const pickedIndex = picked === null ? -1 : prompts.findIndex((turn) => turn.start === picked.at)
  const index = pickedIndex === -1 ? prompts.length - 1 : picked?.before === true && pickedIndex > 0 ? pickedIndex - 1 : pickedIndex
  const chosen = prompts[index]
  const at = chosen?.start ?? null
  const read = useAgentTurn(session === null || at === null ? null : { ...session, at })
```

- Что делает: список ходов для `‹ Prompt 5 of 6 · 3 turns ›` — начала ходов с сообщением человека среди событий, которые
  уже держит Transcript, по правилу модели (`agentTurns`). Сам ход Session спрашивается у `claudeHome.agentTurn` по
  времени этого сообщения. Пока у Transcript есть непрочитанная ранняя часть файла, подпись говорит «of the last N», а ‹
  на первом ходе читает её и затем выбирает ход перед ним (`before`).
- Почему здесь: в канале Ticket-а 04 нет списка ходов — только ход и `next`; бриф разрешал добавить поле в канал. Поле
  не добавлено: счёт ходов потребовал бы читать весь transcript в worker-е при каждом push, а сообщения человека уже
  есть в событиях Transcript.
- Без него: «Prompt N of M» не из чего считать, а ход нечем назвать для канала.
- Требование: [Что строить, пункт 2](../issues/05-вид-sequence.md#что-строить)
- Риски и пробелы test-ов: время сообщения из живого события и время записи в файле должны совпасть; для хода из файла
  это одно и то же время, для живого `prompt` — время, когда worfy отдал сообщение Claude Code. e2e проверяет только
  ход из файла.

## 3. Ход Session — подписка на готовую модель, не события

Code: `src/renderer/agent-turn/turn-store.ts:76-89` · key lines: 85, 88

```ts
export function useAgentTurn(turn: TurnKey | null): TurnRead {
  const key = turn === null ? null : keyOf({ projectRoot: turn.projectRoot, sessionId: turn.sessionId, turn: { at: turn.at } })
  const projectRoot = turn?.projectRoot
  const sessionId = turn?.sessionId
  const at = turn?.at
  const codex = turn?.codex ?? false
  useEffect(() => {
    if (key === null || projectRoot === undefined || sessionId === undefined || at === undefined) return
    const input = { projectRoot, sessionId, turn: { at } }
    open(key, input, codex)
    return () => close(key, input, codex)
  }, [key, projectRoot, sessionId, at, codex])
  return useTurnStore((store) => (key === null ? LOADING : (store.byKey[key] ?? LOADING)))
}
```

- Что делает: пока вид показывает ход Claude Code Session, окно подписано на `claudeHome.watchAgentTurn` через общий
  `pushedChannel`: main присылает ход заново, когда растут файлы. Ход Codex Session спрашивается один раз
  `claudeHome.agentTurn` — main не шлёт его push-ем.
- Почему здесь: spec требует, чтобы renderer получал готовую модель из worker-а индекса, а не события (ADR-0116);
  канал Ticket-а 04 так и устроен. Тикет называет `src/shared/ipc/claude-home.ts` «только вызов».
- Без него: окну пришлось бы читать файлы Session и её Subagent-ов само.
- Требование: [Где в коде](../issues/05-вид-sequence.md#где-в-коде)
- Риски и пробелы test-ов: view Subagent-а строит модель своего хода из уже прочитанных событий (`session` null) —
  канал Subagent-а по `agentId` не знает. Если у такого Transcript есть непрочитанное начало, его шаги не видны, пока
  не прочитано.

## 4. Короткий удачный ответ — на строке вызова, остальное — пунктирная стрелка

Code: `src/renderer/agent-turn/sequence.ts:115-118` · key lines: 117

```ts
export function compactAnswer(step: Step): boolean {
  const took = stepDuration(step)
  return step.isError === false && took !== null && took < LONG_CALL_MS
}
```

- Что делает: решает, остаётся ли ответ `✓ 0.4 s` на строке вызова или получает свою пунктирную стрелку: ошибка,
  вызов от 10 с. От этого же зависит, сворачивается ли вызов в повтор `Read ×N`.
- Почему здесь: тикет задаёт правило и порог 10 с; `sequence.ts` — чистая раскладка строк без DOM.
- Без него: длинный вызов терялся бы среди коротких, а ошибка не имела бы своей строки.
- Требование: [Что строить, пункт 3](../issues/05-вид-sequence.md#что-строить)
- Риски и пробелы test-ов: mutant «без порога 10 с» красный в `test/unit/sequence-view.test.tsx`.

## 5. «Show in Transcript» находит строку вызова

Code: `src/renderer/session/Transcript.tsx:132-137` · key lines: 136

```tsx
function jumpsTo(item: TranscriptItem, jump: TranscriptJump): boolean {
  if (jump.anchor !== undefined) return item.kind === 'text' && item.anchor === jump.anchor
  if (jump.prompt !== undefined) return item.kind === 'prompt' && typedText(item.text) === jump.prompt
  const { toolUseId } = jump
  return (item.kind === 'tools' && item.calls.some((call) => call.id === toolUseId)) || (item.kind === 'subagent' && item.toolUseId === toolUseId)
}
```

- Что делает: прыжок Transcript (до этого — только для комментариев к цитатам) понимает id вызова: строку его группы
  вызовов (свёрнутую Hide tools тоже) или строку Subagent-а, которого он запустил. Строка, которой нет среди
  нарисованных, сначала рисуется; затем `session-mode.ts` прокручивает её в середину и подсвечивает.
- Почему здесь: тикет называет `Transcript.tsx` — «Show in Transcript прокручивает к строке».
- Без него: «Show in Transcript» только переключал бы вид.
- Требование: [Что строить, пункт 4](../issues/05-вид-sequence.md#что-строить)
- Риски и пробелы test-ов: вызов из части файла, которую Transcript ещё не прочитал, не найдётся — вид переключится без
  прокрутки. Шаг Subagent-а ведёт к вызову, который его запустил.

## 6. Переключатель в шапке и скрытый Hide tools

Code: `src/renderer/session/SessionView.tsx:344-347` · key lines: 345, 347

```tsx
  const modes = useSessionMode(quotes)
  const sequence = !product && modes.mode === 'sequence'
  // The files its turns are read from: none before the Vendor named the Session (a `pending-…` id).
  const turnFiles = root === undefined || claudeSessionId === null || claudeSessionId.startsWith('pending-') ? null : { projectRoot: root, sessionId: claudeSessionId, codex: vendor === 'codex' }
```

- Что делает: режим вида живёт в панели; в режиме Sequence шапка не рисует Hide tools, а Transcript остаётся
  смонтированным, но скрытым, — чтобы вернуться туда, где читатель был. У Product Session переключателя нет.
- Почему здесь: тикет называет `SessionView.tsx`, `session.css` и `ExternalSessionPanel.tsx`; переключатель — справа
  рядом с Hide tools.
- Без него: Sequence не открыть.
- Требование: [Что строить, пункт 1](../issues/05-вид-sequence.md#что-строить)
- Риски и пробелы test-ов: ширину шапки при окне 1280 px проверяет только e2e, локально он не запускался (решение
  владельца: без локального e2e). В окне по умолчанию сегменты — иконки, имена — при шапке от 1400 px.

## 7. Что сознательно не меняли

Канал `claudeHome.agentTurn` и модель хода (`src/shared/agent-turn/model.ts`) не менялись. Полоса «Where time went»,
live-ход и ожидание человека из журнала — Ticket-ы 06 и 07: вид рисует ожидание, если модель его даст, но чтение
старого хода ожиданий не передаёт.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx` — exit 1 до вида (модуля нет), exit 0 после.
- `node scripts/vitest-electron.mjs` на 32 файлах, которые импортируют `SessionView`, `ExternalSessionPanel`,
  `Transcript` или `agent-turn/`, вместе с `row-window.test.ts` и `agent-turn-model.test.ts` — exit 0, 863 test-а.
- Mutant-ы: без порога 10 с — красный `sequence-view.test.tsx`; Hide tools в режиме Sequence — красный
  `session-view.test.tsx`; прыжок без строк вызовов — красные `transcript-hide-tools.test.tsx` и
  `sequence-view.test.tsx`; первая группа parallel пропущена — красный `sequence-view.test.tsx`.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. e2e `test/e2e/session-view.spec.ts` написан, локально не запускался.
- После review (REJECTED, первый раунд): новый `jump` самой панели («Show it» комментария) возвращает режим Transcript
  (`session-mode.ts`); пустой вид при непрочитанном начале transcript-а даёт «‹ Load earlier»; ошибка внутри серии
  одного tool рвёт серию; закрытие вида вызывает `claudeHome.unwatchAgentTurn`. Mutant-ы каждого из четырёх —
  красный `sequence-view.test.tsx`, каждый на своём test-е.
- После красного CI: цвет Subagent-а берётся из token-а `--sequence-subagent` в `tokens.css`, а не из `--kind-subagent`
  (`node-kind-header.test.tsx` красный на старой строке, зелёный после). Переключатель занял около 66 px шапки, и на
  Windows имя модели при 1280 px сжалось до 0 (e2e `codex-session.spec.ts`). Слова «this session» у поля Week теперь
  видны только в шапке от 1400 px и возвращают это место. jsdom не считает layout, поэтому это держит только e2e.

## Проверить себя

1. Почему вид не просит у main список ходов Session, а считает их сам?
   Ответ: Канал отдаёт один ход и `next`; сообщения человека уже есть в событиях Transcript, а счёт по файлу потребовал
   бы читать весь transcript при каждом push.
   Строки: `src/renderer/agent-turn/SequenceView.tsx:62-72`
2. Что увидит человек, если вызов шёл 12 с и прошёл успешно?
   Ответ: Строку вызова без ответа и отдельную пунктирную стрелку назад с `✓ 12.0 s`, потому что `compactAnswer` ложен
   при 10 с и больше.
   Строки: `src/renderer/agent-turn/sequence.ts:115-118`
3. Куда ведёт «Show in Transcript» у шага Subagent-а?
   Ответ: К вызову Agent, который запустил этого Subagent-а: шагов Subagent-а в Transcript Session нет.
   Строки: `src/renderer/agent-turn/SequenceView.tsx:473-474`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> PR #2832 (worfy-agent-turn 05), head 22ebe8a45, CI-fix round checked by the orchestrator on the delta (eb35144c6..22ebe8a45, 7 files, +29 −4).
> - The red unit test test/unit/node-kind-header.test.tsx:478 is fixed without touching it: src/renderer/agent-turn/sequence.css:13 takes the Subagent colour through a theme token `--sequence-subagent` (src/renderer/theme/tokens.css:113, on :root like its dark override), so no file outside the allowed three names var(--kind-…). The test was red on the old line and is green now per the implementer's run.
> - The windows-e2e failure test/e2e/codex-session.spec.ts:199 (model chip width 0 at 1280 px): the header row is one overflow-hidden line and the new Transcript | Sequence switch took ~66 px from the model's name. Fix in layout, not in the test: the words «this session» after the week's share show only in a header ≥ 1400 px (src/renderer/session/session.css:317-327, same container-width rule as the switch labels); «Week ≈…%» and its tooltip stay. docs/features/sessions.md updated. Whether the model keeps > 12 px on Windows is a font-width estimate: windows-e2e on CI decides at land.
>
> Review depth: medium — ticket default (delta check by the orchestrator)
> Review tokens: not measured

Code: `test/unit/node-kind-header.test.tsx:478-478` · key lines: 478

```tsx
  it('outside the theme only kind-colours.ts, for the Epic frame’s ground epic-frame.css, and for the worfy Guide’s diagrams scene-colours.ts name a kind-* role', () => {
```

Code: `src/renderer/agent-turn/sequence.css:13-13` · key lines: 13

```css
  --w-seq-subagent: var(--sequence-subagent);
```

Code: `src/renderer/theme/tokens.css:113-113` · key lines: 113

```css
  --sequence-subagent: var(--kind-subagent);
```

Code: `test/e2e/codex-session.spec.ts:199-199` · key lines: 199

```ts
    await expect.poll(() => view.getByTestId('session-model').evaluate((element) => element.clientWidth)).toBeGreaterThan(12)
```

Code: `src/renderer/session/session.css:317-327` · key lines: 317

```css
/* The switch takes about 66 px of a header short of room (at 1280 px the model's name kept 18 px before it). The
   words «this session» after the week's share give those back below 1400 px: «Week ≈1.6%» stays, and the field's
   tooltip says whose share it is. */
.w-session__fact-label--share-tail {
  display: none;
}

@container w-session-bar (width >= 1400px) {
  .w-session__fact-label--share-tail {
    display: inline;
  }
```
