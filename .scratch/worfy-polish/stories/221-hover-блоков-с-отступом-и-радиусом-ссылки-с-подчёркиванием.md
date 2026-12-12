# Code story — worfy-polish 221: Hover: у блоков отступ и радиус, у текстовых ссылок подчёркивание

Kind: pr · Epic: worfy-polish · Ticket: 221 · PR: - · Language: ru

## 1. Что было не так

Общее правило controls в `src/renderer/theme/tokens.css` кладёт под указателем на любую кнопку вуаль — inset
`box-shadow` на весь блок элемента. У плиток Results, вкладок панели Work / Context / Session и кнопок-ссылок
(«Open Ticket», «View all», «← Work») нет ни отступа, ни радиуса, поэтому hover выглядел голым прямоугольником впритык
к тексту. Владелец на снимках панели Work попросил: блоки — с отступом и радиусом, как строки In work; текстовые
ссылки — подчёркивание без прямоугольника.

- Требование: [Решения владельца](../issues/221-hover-блоков-с-отступом-и-радиусом-ссылки-с-подчёркиванием.md#решения-владельца)

## 2. Два общих стиля hover в теме

Code: `src/renderer/theme/tokens.css:429-449` · key lines: 430, 431, 434, 437, 447, 448

```css
.w-hover-block {
  padding: 6px 8px;
  border-radius: var(--radius-button);
}
.w-hover-block--flush {
  margin: -6px -8px;
}
.w-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  text-align: left;
  text-underline-offset: 2px;
}
.w-link:hover:where(:not(:disabled, [aria-disabled='true'])),
.w-link:focus-visible {
  box-shadow: none;
  text-decoration-line: underline;
}
```

- Что делает: `.w-hover-block` даёт блоку отступ и радиус строк In work; вуаль по-прежнему кладёт общее правило
  controls, теперь внутри скруглённого блока. `--flush` возвращает отступ отрицательным полем, чтобы текст не сдвинулся.
  `.w-link` сбрасывает кнопку в текст, а на hover и на фокусе клавиатуры снимает вуаль (`box-shadow: none` побеждает
  общее правило нулевой специфичности) и подчёркивает. Кольцо фокуса ссылка не задаёт — остаётся общее.
- Почему здесь: Ticket называет `tokens.css` рядом с правилами controls местом общего стиля и предлагает имена
  `w-hover-block` и `w-link`. Компоненты подключают классы в разметке и в своём CSS оставляют только цвет и размер.
- Без него: каждая кнопка-ссылка повторяла бы свой сброс, и вуаль общего правила снова рисовала бы прямоугольник.
- Требование: [Что строить](../issues/221-hover-блоков-с-отступом-и-радиусом-ссылки-с-подчёркиванием.md#что-строить)
- Риски и пробелы test-ов: класс компонента грузится после `tokens.css` и с той же специфичностью перебивает свойства
  `.w-link` и `.w-hover-block`; поэтому сброс (`padding: 0` и прочее) из правил компонентов убран. Вкладка панели своим
  правилом (`0 7px`, специфичнее класса) оставляет свой отступ и берёт у класса только радиус.

## 3. Линия выбранной вкладки — под скруглённым блоком

Code: `src/renderer/project-panel/project-panel.css:73-97` · key lines: 74, 77, 89, 95, 96

```css
.w-project-panel__tabs [role='tab'] {
  position: relative;
  height: 30px;
  /* 2 px at the bottom: the room the line's old border took, so the label stays where it was. */
  padding: 0 7px 2px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--text-12);
  white-space: nowrap;
}
.w-project-panel__tabs [role='tab'][aria-selected='true'] {
  color: var(--text);
  font-weight: 600;
}
.w-project-panel__tabs [role='tab'][aria-selected='true']::after {
  content: '';
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 2px;
  background: var(--accent);
}
```

- Что делает: вкладка получила `.w-hover-block` (радиус hover), а 2-пиксельная линия выбранной вкладки нарисована
  псевдоэлементом у нижнего края, а не `border-bottom`.
- Почему здесь: Ticket называет вкладки (`project-panel.css`) среди блоков; причина переноса линии — радиус: с ним
  нижняя граница загибалась бы на концах. Сам этот довод в тикете не записан — это выбор, названный в «Итог».
- Без него: у выбранной вкладки линия подчёркивания закруглялась бы вверх на концах.
- Требование: [Что строить](../issues/221-hover-блоков-с-отступом-и-радиусом-ссылки-с-подчёркиванием.md#что-строить)
- Риски и пробелы test-ов: 2 px отступа снизу возвращают место снятой рамки, и подпись стоит, где стояла (раунд 2:
  без них она сдвигалась на 1 px вниз). Вид линии проверяет только ручной пункт тикета и снимки, не test.

## 4. Test перечисляет правила с прямоугольным hover

Code: `test/unit/hover-shape.test.ts:156-170` · key lines: 158, 159, 161, 166, 167, 169

```ts
  it('paints a background or a veil only on a rounded box', () => {
    const square = rules.flatMap((rule) => {
      if (!['background', 'background-color', 'box-shadow'].some((property) => paints(rule.declarations.get(property)))) return []
      return rule.selectors.filter((selector) => selector.includes(':hover') && !isRounded(selector) && !(selector in SQUARE_HOVER)).map((selector) => `${rule.at} ${selector}`)
    })
    expect(square).toEqual([])
  })

  it('leaves no button reset to bare text without the link or the block', () => {
    const bare = rules.flatMap((rule) => {
      if (!/^0(px)?$/.test(rule.declarations.get('padding') ?? '') || !/^(none|transparent)$/.test(rule.declarations.get('background') ?? '')) return []
      return rule.selectors.filter((selector) => !isRounded(selector) && !(selector in BARE_BUTTONS) && selector !== '.w-link').map((selector) => `${rule.at} ${selector}`)
    })
    expect(bare).toEqual([])
  })
```

- Что делает: читает все `.css` renderer-а, разбирает правила (и внутри `@media`) и находит два вида мест: правило
  `:hover` с фоном или вуалью у элемента, которому ни одно правило не даёт радиус, и кнопку, сброшенную в голый текст
  (`padding: 0` и фон `none`) без радиуса. Исключения — два списка в test-е, у каждого причина; третий `it` требует,
  чтобы каждое исключение ещё совпадало с правилом.
- Почему здесь: пункт 4 «Что строить» просит такой test и список исключений в нём.
- Без него: новая кнопка-ссылка с `padding: 0` снова получила бы прямоугольную вуаль, и ничто бы этого не заметило.
- Требование: [Что строить](../issues/221-hover-блоков-с-отступом-и-радиусом-ссылки-с-подчёркиванием.md#что-строить)
- Риски и пробелы test-ов: радиус ищется по классам самого селектора и только в правилах без `:hover` и `:focus`
  (раунд 2: радиус фокуса плитки прятал её `padding: 0`, а такой mutant выживал); элемент, который получает радиус от другого
  класса на той же кнопке (`.w-button--icon` от `.w-button`), стоит в исключениях. Класс из разметки (`w-hover-block`
  в TSX) test не видит — это проверяют component test-ы панели (`project-panel-results`, `-in-work`, `-needs-you`) и
  e2e `controls.spec.ts`.

## 5. Что сознательно не меняли

Строки списков с полосой выбора слева (Acceptance, PR inbox) и дорожки таймлайнов Flight Recorder и Work track
остались прямоугольными: радиус загнул бы полосу, а дорожки идут от края до края. Пункты меню без своего класса — Ticket
222. Вариант `link` компонента Button (`theme/button.css`) не тронут: e2e ждёт у него вуаль.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/hover-shape.test.ts` — до правки exit 1 (4 из 5 красные), после — exit 0.
- Новые проверки классов в `project-panel-results`, `project-panel-in-work`, `project-panel-needs-you` — до правки
  exit 1 (4 красных), после — exit 0.
- Все unit- и contract-test-ы затронутых модулей (145 файлов) — exit 0; `pnpm typecheck` — exit 0.
- Mutant-ы, все красные: без `box-shadow: none` у `.w-link`, без радиуса у `.w-changes__twist`, без `w-hover-block` у
  плитки Results, без `w-link` у действия Needs you; в раунде 2 — `padding: 0` обратно у `.w-results__tile` и без
  `w-hover-block` у плитки Library.
- Раунд 2: плитки Results и Library стали `--flush` с `gap: 12px 16px` — рамки снова вровень с заголовком.
- e2e `controls.spec.ts` локально не запускался — его гоняет CI.

## Проверить себя

1. Почему ссылке достаточно `box-shadow: none` в своём hover, чтобы вуаль пропала, хотя общее правило тоже задаёт
   `box-shadow`?
   - Ответ: общее правило обёрнуто в `:where()` и имеет нулевую специфичность, а `.w-link:hover` — специфичность
     класса и псевдокласса, поэтому его `box-shadow: none` побеждает.
   - Строки: `src/renderer/theme/tokens.css:445-449`
2. Почему линия выбранной вкладки стала псевдоэлементом, а не осталась нижней рамкой?
   - Ответ: у вкладки теперь радиус блока; нижняя рамка с радиусом загибается на концах, а `::after` с
     `position: absolute` рисует прямую линию во всю ширину.
   - Строки: `src/renderer/project-panel/project-panel.css:89-97`

## 7. Что нашёл review и что осталось

> VERIFIED: NARROW round 2 — main merged without losing its behaviour; the three round-1 lows are fixed; new links and badges follow the hover rule
>
> Head 8909bcad3 (one merge commit over main db7226f13 plus the fixes), narrow re-review.
>
> Checked: against main, NeedsYou.tsx and Waiting.tsx differ only by the w-link class (Send again, Done, Open, Send, Details, Open Ticket, an Ask's Open, the Decision link, the Waiting toggle); main's code, including the Details button, is unchanged; every button that lost its reset has .w-link or .w-hover-block. Lows fixed: tiles use --flush with a 12px 16px grid gap and width calc(100% + 16px) (project-panel.css:716-734, library.css:123-130) — the regenerated PNGs show frames aligned with the Results heading and «View all»; hover-shape.test.ts:87-91 counts a radius only from rules without :hover/:focus and library-view.test.tsx:324-328 checks the Library tile class — both round-1 mutants are red; the tab keeps 2 px bottom padding where the border was, the selected line is ::after (project-panel.css:71-97), the label stays in place. Focus: tokens.css loads first (main.tsx:4); .w-link:focus-visible adds only the underline and box-shadow none, the shared outline stays; elements remain <button>. Screenshots carry no paths, names or tokens.
>
> Low (not blocking):
> - test/unit/project-panel-needs-you.test.tsx:373 — w-link is asserted only on Send again; removing it from the Waiting toggle (Waiting.tsx:22) keeps all 39 tests green; same for Done, Open, Details.
>
> Commands: pnpm install --frozen-lockfile EXIT=0; vitest hover-shape, library-view, project-panel-needs-you, project-panel-results, project-panel-in-work — 124 tests EXIT=0; pnpm typecheck EXIT=0; pnpm lint EXIT=0; mutants: padding 0 on the Results tile — killed; no w-hover-block on the Library tile — killed; no w-link on the Waiting toggle — survives (low). Not verified: the real app in both themes.
>
> Review depth: low — ticket header (narrow round 2)
> Review tokens: 72 360

Code: `test/unit/project-panel-needs-you.test.tsx:373-373` · key lines: 373

```tsx
    expect(within(mark).getByRole('button', { name: 'Send again' }).classList.contains('w-link')).toBe(true)
```
