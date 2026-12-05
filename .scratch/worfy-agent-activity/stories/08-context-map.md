# Code story — worfy-agent-activity 08: Context Map: popover у кольца context meter, вариант A прототипа, семь цветовых токенов для двух тем

Kind: pr · Epic: worfy-agent-activity · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Context meter показывал кольцо и процент до autocompact, но не говорил, из чего состоит контекст. Разбивку событию
`context` уже давал Ticket 07, а показать её было негде. В токенах worfy не было цветов для частей.

- Требование: [Что происходит](../issues/08-context-map.md#что-происходит)

## 2. Кольцо открывает Context Map, когда есть что показать

Code: `src/renderer/session/composer/ContextMeter.tsx:112-118` · key lines: 113, 115

```tsx
  // Nothing to show before the first answer: the ring opens the Context Map only with one.
  if (usage === null || percent === null || said === null) return ring
  return (
    <ContextMap usage={usage} percent={percent} label={said}>
      {ring}
    </ContextMap>
  )
```

- Что делает: прежний meter (`ring`) без данных остаётся как был; с данными он завёрнут в Context Map, который
  делает его триггером popover-а.
- Почему здесь: Ticket называет `ContextMeter.tsx` в «Где в коде». Почему без данных нет кнопки — выбор этого Ticket-а,
  записан в «Итог»: показать нечего.
- Без него: кольцо не открывало бы ничего.
- Требование: [Что строить](../issues/08-context-map.md#что-строить), пункт 1
- Риски и пробелы test-ов: вид кольца и его место в строке hint проверяет только e2e `test/e2e/context-meter.spec.ts`
  в CI; локально он не запускался.

## 3. Native button и popover kit-а

Code: `src/renderer/session/ContextMap.tsx:135-157` · key lines: 138, 148, 149

```tsx
export function ContextMap({ usage, percent, label, children }: { usage: ContextUsage; percent: number; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Context Map"
      testId="context-map"
      className="w-context-map"
      side="top"
      align="end"
      sideOffset={8}
      initialFocus="popup"
      trigger={
        <button type="button" className="w-context-map__trigger" data-testid="context-map-trigger" aria-label={`Context Map · ${label}`}>
          {children}
        </button>
      }
    >
      <Content usage={usage} percent={percent} />
    </Popover>
  )
}
```

- Что делает: popover kit-а с именем «Context Map» над кольцом; триггер — native `<button>`, поэтому Enter и Space
  нажимают его так же, как щелчок. Имя кнопки повторяет то, что говорит meter.
- Почему здесь: Ticket требует popover kit-а (`Popover.tsx` в «Где в коде») и открытие «щелчком и клавишей». Почему
  имя кнопки несёт слова meter: содержимое кнопки не читается как meter — выбор этого Ticket-а, в «Итог».
- Без него: с клавиатуры Context Map не открылся бы, а screen reader слышал бы у кольца только «Context Map».
- Требование: [Что строить](../issues/08-context-map.md#что-строить), пункт 1
- Риски и пробелы test-ов: jsdom не превращает Enter в щелчок, поэтому component test проверяет только, что кольцо —
  native `button` в порядке Tab; само нажатие Enter — в e2e, только в CI.

## 4. Итог, полоса, список, свободное место последним; Codex — строка без разбивки

Code: `src/renderer/session/ContextMap.tsx:95-121` · key lines: 96, 103, 105, 109, 112, 114

```tsx
  // A part with no tokens is left out, as Claude Code's own renderers do (the SDK's SDKContextUsageCategory).
  const parts = (usage.breakdown?.parts ?? []).filter((part) => part.tokens > 0)
  return (
    <>
      <div className="w-context-map__title">Context Map</div>
      <div className="w-context-map__total" data-testid="context-map-total">
        {totalOf(usage, percent)}
      </div>
      {parts.length === 0 ? (
        <p className="w-context-map__none" data-testid="context-map-none">
          No breakdown: this Session’s agent reports only the total.
        </p>
      ) : (
        <>
          <Bar usage={usage} parts={parts} />
          <ul className="w-context-map__list">
            {parts.map((part, index) => (
              <Row key={`${part.part}-${index}`} part={part} used={usage.totalTokens} />
            ))}
            <li className="w-context-map__row" data-testid="context-map-row" data-part="free">
              <span className="w-context-map__swatch w-context-map__swatch--free" aria-hidden="true" />
              <span className="w-context-map__name">{thresholdOf(usage) === null ? 'Free' : 'Free before autocompact'}</span>
              <span className="w-context-map__tokens">{formatTokens(freeOf(usage))}</span>
              <span className="w-context-map__share" />
            </li>
          </ul>
        </>
```

- Что делает: части с нулём токенов отброшены. Без частей (Codex, старый Claude Code) popover пишет, что разбивки
  нет; итог и размер окна стоят над этой строкой. С частями — полоса, строки частей в порядке разбивки и последней
  строкой свободное место.
- Почему здесь: вид — вариант A, выбранный владельцем (spec, «Решения владельца», 2026-12-04, «Давай А»). Почему
  Codex узнаётся по отсутствию разбивки, а не по Vendor — выбор этого Ticket-а, в «Итог». Части с нулём токенов
  скрыты, потому что так делает сам Claude Code: в SDK у типа `SDKContextUsageCategory` сказано, что строки с нулём токенов
  обычно скрывают (ревью, раунд 1).
- Без него: Codex Session открывала бы пустой popover.
- Требование: [Что строить](../issues/08-context-map.md#что-строить), пункты 2 и 4
- Риски и пробелы test-ов: полоса проверена по атрибутам (`data-part`, `flex-grow`, `left` отметки), а не по
  пикселям; снимков popover-а в PR нет.

## 5. Свободное место считается так же, как кольцо

Code: `src/renderer/session/context-map.ts:39-43` · key lines: 41, 42

```ts
export function freeOf(usage: ContextUsage): number {
  const threshold = thresholdOf(usage)
  if (threshold !== null) return Math.max(threshold - usage.totalTokens, 0)
  return usage.breakdown?.freeTokens ?? Math.max(usage.windowTokens - usage.totalTokens, 0)
}
```

- Что делает: при пороге autocompact свободное место — порог минус занятое; без порога — строка `free` Claude Code,
  а без неё — остаток окна.
- Почему здесь: итог, полоса и последняя строка списка берут одно число. Почему от порога, а не из строки `free`
  Claude Code: кольцо считает процент от порога — выбор этого Ticket-а, в «Итог».
- Без него: «left before autocompact» в итоге и «Free before autocompact» в списке могли бы разойтись.
- Требование: [Что строить](../issues/08-context-map.md#что-строить), пункт 2
- Риски и пробелы test-ов: у каждой ветки свой test, и mutant каждой красный: порог при autocompact off не
  учитывается; без порога и без строки `free` — остаток окна; за порогом — «0 left», не отрицательное число. Test
  задаёт `freeTokens`, отличный от «порог минус занятое», чтобы ветка порога не прошла незамеченной.

## 6. Цвет привязан к части, токены — в обеих темах

Code: `src/renderer/session/context-map.ts:10-19` · key lines: 11, 17, 18

```ts
export const PART_COLOURS: Readonly<Record<ContextPartId, string>> = {
  messages: 'var(--context-messages)',
  system_tools: 'var(--context-system-tools)',
  memory_files: 'var(--context-memory-files)',
  mcp_tools: 'var(--context-mcp-tools)',
  system_prompt: 'var(--context-system-prompt)',
  skills: 'var(--context-skills)',
  custom_agents: 'var(--context-custom-agents)',
  other: 'var(--text-muted)',
}
```

- Что делает: цвет берётся по ключу части, а не по месту в списке; незнакомая часть (`other`) — нейтральная.
  Значения токенов — палитра прототипа (`--s1`…`--s7`) в `src/renderer/theme/tokens.css`, светлая и тёмная.
- Почему здесь: spec, «Цвета частей»: «Цвет привязан к части, а не к её месту по размеру». Почему `other` —
  `--text-muted`: не записано в spec, выбор этого Ticket-а, в «Итог».
- Без него: при смене размеров части поменялись бы цветами.
- Требование: [Что строить](../issues/08-context-map.md#что-строить), пункт 3
- Риски и пробелы test-ов: у четырёх светлых цветов контраст с фоном ниже 3:1; это принято в spec, потому что список
  всегда пишет имя и токены. axe в обеих темах — только в e2e в CI.

## 7. Как проверено

- Новый `test/unit/context-map.test.tsx` до кода: 9 из 10 test-ов упали, exit 1; после — 10 test-ов, exit 0.
- Шесть mutant-ов, каждый поодиночке, все красные: Skills с цветом Messages; свободное место без ветки порога
  (сначала выжил — test получил `freeTokens`, отличный от «порог минус занятое», после этого красный); строка не
  раскрывается; свободное место не строка списка; тёмный токен Skills; кольцо без Context Map.
- Unit test-ы затронутых модулей (composer, Session view, kit Popover, токены, fixture-ы agent-scripts) — 42 файла,
  exit 0; на commit-е PR — 10 файлов, exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался по брифу; e2e — только в CI.
- Раунд 2 (ревью): пять новых test-ов. Два из них до правки упали, exit 1: запас autocompact за порогом выходил за
  окно, а части с нулём токенов не скрывались. После правки 15 test-ов, exit 0. Шесть новых mutant-ов, все красные:
  `thresholdOf` без `autoCompactEnabled`; без остатка окна (`freeTokens ?? 0`); без нижней границы 0; части с нулём
  токенов не отброшены; запас до порога, а не до занятого; полоса без `aria-hidden`.

## Проверить себя

1. Почему кольцо до первого ответа не кнопка?
   - Ответ: без `usage` Context Map показать нечего, поэтому `ContextMeter` возвращает прежний meter без обёртки.
   - Строки: `src/renderer/session/composer/ContextMeter.tsx:113`
2. Почему «Free before autocompact» не берётся из строки `free` Claude Code, когда порог известен?
   - Ответ: кольцо считает долю от порога; итог, полоса и список берут то же число — порог минус занятое.
     Строка `free` нужна только без порога.
   - Строки: `src/renderer/session/context-map.ts:41`, `src/renderer/session/context-map.ts:42`
3. Что увидит владелец Codex Session, открыв Context Map?
   - Ответ: итог с размером окна и строку «No breakdown: this Session’s agent reports only the total.» — без полосы и
     списка, потому что у события нет частей.
   - Строки: `src/renderer/session/ContextMap.tsx:103`, `src/renderer/session/ContextMap.tsx:105`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-agent-activity 08 (the Context Map popover of the context meter ring), head 9b1fe46b1, both lenses on the delta 56abfa77b..9b1fe46b1.
>
> - Finding 1 fixed: a test with autocompact off and threshold 167000; the mutant without `autoCompactEnabled` in `thresholdOf` (context-map.ts:32) goes red.
> - Finding 2 fixed: a test without a threshold and with `freeTokens: null` expects 103.1K; the mutant `freeTokens ?? 0` goes red. The 0 floor is covered («past the threshold» expects «0 left»; the mutant without `Math.max(…, 0)` goes red).
> - Lows taken: zero-token parts hidden (ContextMap.tsx:96, mutant red); above the threshold the reserve is window − max(threshold, used), so 180K used in a 200K window gives 180000 + 0 + 20000 = 200000 (mutant red); a test for `aria-hidden` on the bar; the test header path.
> - «Итог» and the Code story match the code; their line references point to the right lines.
>
> Low (not blocking): if every part has zero tokens, the filter leaves an empty list and the popover says «No breakdown…» although a breakdown came; ContextMeter.tsx:113 — a `context` with `usage: null` while the popover is open unmounts it and focus goes to body.
>
> Ran: context-map, context-meter, session-view, kit-popover exit 0; pnpm typecheck exit 0; 5 mutants exit 1, restored. Not run: e2e (by rule) — item 3 (axe in both themes) waits for CI.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 135645
