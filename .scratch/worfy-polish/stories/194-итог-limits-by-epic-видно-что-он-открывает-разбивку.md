# Code story — worfy-polish 194: Итог «Limits by Epic» видно как кнопку, которая открывает разбивку

Kind: pr · Epic: worfy-polish · Ticket: 194 · PR: - · Language: ru

## 1. Что было не так

Итог недели рядом с «Limits by Epic» в Work track уже был кнопкой: щелчок открывал «Where the Limits went». Но выглядел
он как соседние KPI часов, которые не нажимаются; отличие появлялось только при наведении (подчёркнутая подпись).
Владелец при приёмке worfy-limits-ledger 14 не понял, что туда можно щёлкнуть.

- Требование: [Что происходит](../issues/194-итог-limits-by-epic-видно-что-он-открывает-разбивку.md#что-происходит)

## 2. Знак раскрытия и aria-expanded на кнопке итога

Code: `src/renderer/work-track/SummaryRow.tsx:118-132` · key lines: 124, 125, 129, 130

```tsx
      <button
        type="button"
        className="w-wt-kpi w-wt-kpi--button"
        data-testid="work-track-limits-total"
        title={total.title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <b className="w-wt-kpi__value">{total.value}</b>
        <span className="w-wt-kpi__words">{total.words}</span>
        <span className="w-wt-kpi__disclosure" data-testid="work-track-limits-disclosure" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
```

- Что делает: после подписи итога стоит знак `▸`; пока панель открыта — `▾` и `aria-expanded="true"`. Щелчок
  переключает панель, а не только открывает её. Знак скрыт от screen reader-а: состояние ему говорит `aria-expanded`.
  Кнопка одна и та же и с процентом, и без него («not enough data yet»), так что п. 4 выполняется без отдельной ветки.
- Почему здесь: Ticket называет `SummaryRow.tsx` кнопкой итога; знак, `aria-expanded` и закрытие вторым щелчком —
  п. 1 и 3 «Что строить». Почему знак — шеврон, а не «Details ›» (Ticket разрешает оба) — not recorded.
- Без него: итог снова неотличим от KPI часов, пока на него не наведён указатель.
- Требование: [Что строить, п. 1, 3, 4](../issues/194-итог-limits-by-epic-видно-что-он-открывает-разбивку.md#что-строить)
- Риски и пробелы test-ов: component test в jsdom видит знак, его текст и `aria-expanded`, но не видит, как кнопка
  выглядит; это пункт «вручную» владельца.

## 3. Переключение и tooltip с названием действия

Code: `src/renderer/work-track/SummaryRow.tsx:32-34` · key lines: 33, 34

```tsx
/** What a click on the total does, in every tooltip of it (worfy-polish 194: the owner could not tell it opens anything). */
const OPEN_TIP = 'Click to open Where the Limits went — by Ticket, role, round, model, Vendor and cache losses.'
const LIMITS_TIP = `Estimate from tokens at this window's rate; work outside this Machine is not counted. ${OPEN_TIP}`
```

- Что делает: tooltip итога заканчивается названием действия. Строки без оценки (только tokens, «not enough data
  yet») тоже получают `OPEN_TIP` после своей причины.
- Почему здесь: п. 2 «Что строить» — подпись или tooltip называет действие; tooltip итога уже собирался в этом файле.
- Без него: tooltip без оценки не говорил бы, что щелчок что-то открывает.
- Требование: [Что строить, п. 2](../issues/194-итог-limits-by-epic-видно-что-он-открывает-разбивку.md#что-строить)
- Риски и пробелы test-ов: test проверяет точный tooltip без оценки и конец tooltip-а с оценкой; tooltip «no share»
  (только Codex) проверен только чтением кода.

## 4. Рамка из токенов темы

Code: `src/renderer/work-track/work-track.css:145-170` · key lines: 145, 150, 151, 153, 162, 163, 168

```css
.w-wt-kpi.w-wt-kpi--button {
  font: inherit;
  color: inherit;
  text-align: left;
  padding: 2px var(--space-2);
  background: var(--surface-raised);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  cursor: pointer;
}
.w-wt-kpi.w-wt-kpi--button:hover {
  border-color: var(--accent);
}
.w-wt-kpi--button:hover .w-wt-kpi__words {
  color: var(--text);
  text-decoration: underline;
}
.w-wt-kpi.w-wt-kpi--button[aria-expanded='true'] {
  background: var(--selected);
  border-color: var(--accent);
}
.w-wt-kpi__disclosure {
  margin-left: 6px;
  color: var(--accent);
  font-size: var(--text-11);
}
```

- Что делает: итог в рамке `--border-strong` на фоне `--surface-raised`, при наведении рамка `--accent`, открытый —
  фон `--selected`; знак цвета `--accent`. Селектор из двух классов: правило `.w-wt-kpi` стоит в файле ниже и иначе
  вернуло бы левую границу и отступ KPI часов.
- Почему здесь: Ticket называет `work-track.css` (`.w-wt-kpi--button`); п. 1 и 5 — рамка или фон из токенов темы,
  светлая и тёмная.
- Без него: знак есть, но кнопка по-прежнему плоская, как KPI часов.
- Требование: [Что строить, п. 1, 5](../issues/194-итог-limits-by-epic-видно-что-он-открывает-разбивку.md#что-строить)
- Риски и пробелы test-ов: CSS не проверяется test-ом; вид в обеих темах — пункт «вручную».

## 5. Что сознательно не меняли

`LimitsPanel.tsx` не тронут: открытое состояние живёт в `SummaryRow`, панель только закрывается по Esc и `✕`.
`aria-controls` не добавлен: для него панели нужен `id`, а Ticket разрешает править панель только ради состояния.
e2e `work-track.spec.ts` не правился: его проверка текста итога начинается с `^` и знак в конце ей не мешает.

## 6. Как проверено

`pnpm test test/unit/work-track-panel.test.tsx` сначала exit 1 (3 failed), после правки exit 0. Все 9 файлов unit- и
contract-test-ов work-track — exit 0 (133 passed). `pnpm typecheck`, `pnpm lint` — exit 0; gate fast — exit 0.
Мутанты: второй щелчок не закрывает, знак не меняется, `aria-expanded` всегда false — каждый даёт красный test.

## Проверить себя

1. Почему у знака `aria-hidden="true"`, а состояние всё равно доступно screen reader-у?
   - Ответ: состояние несёт `aria-expanded` на самой кнопке; знак — только для глаз и иначе попал бы в имя кнопки.
   - Строки: `src/renderer/work-track/SummaryRow.tsx:124-130`
2. Что сломалось бы, если бы правило рамки было записано одним классом `.w-wt-kpi--button`?
   - Ответ: правило `.w-wt-kpi` той же силы стоит ниже в файле и вернуло бы кнопке отступ и левую границу KPI часов.
   - Строки: `src/renderer/work-track/work-track.css:145-153`
3. Почему итог без процента не требует своей ветки, чтобы выглядеть и открываться так же?
   - Ответ: это одна и та же кнопка; меняются только значение, подпись и tooltip, а знак и переключение общие.
   - Строки: `src/renderer/work-track/SummaryRow.tsx:118-132`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Review depth: low. Lens: correctness + tests, at fa1b07aa5.
>
> Holds: toggle (`aria-expanded={open}`, `onClick={toggle}`, `SummaryRow.tsx:124-125`; Esc and ✕ still close); sign ▸/▾ (`:129-131`); the no-estimate branch keeps the same button, sign and OPEN_TIP; hour KPIs unchanged (no sign, no aria-expanded — asserted); `.w-wt-kpi.w-wt-kpi--button` outranks the later `.w-wt-kpi`; tokens defined in light and dark; e2e `work-track.spec.ts:522` is a prefix match, the trailing sign keeps it valid; feature pages en/ru match the code. Mutants red: a second click not closing (1 failed), the sign stuck on ▸ (2 failed).
>
> Low (non-blocking): the Codex-only total's tooltip (`SummaryRow.tsx:66`) has no assertion — a mutant dropping OPEN_TIP there survived; `test/unit/work-track-panel.test.tsx:92` lost the space before the quote.
>
> Ran: 9 work-track unit+contract files exit 0 (133 passed), pnpm typecheck 0, pnpm lint 0, evidence-check --changed 0, story-check 0.

Code: `test/unit/work-track-panel.test.tsx:92-92` · key lines: 92

```tsx
const NO_WEIGHT_TIP ='no share: Codex responses are not weighed: tokens only'
```
