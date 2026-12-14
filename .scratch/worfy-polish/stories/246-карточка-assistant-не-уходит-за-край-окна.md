# Code story — worfy-polish 246: Карточка Assistant не уходит за край окна

Kind: pr · Epic: worfy-polish · Ticket: 246 · PR: - · Language: ru

## 1. Что было не так

Speech card Assistant-а стоит `position: fixed` рядом с кнопкой Assistant на rail, и её высота ничем не ограничена.
Item с длинным текстом делал карточку выше окна: кнопки item-а и «N more in Assistant» уходили за нижний край окна, а
прокрутить карточку было нельзя.

- Требование: [Что происходит](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#что-происходит)

## 2. Предел высоты считается там же, где место карточки

Code: `src/renderer/assistant/AssistantSpeech.tsx:29-38` · key lines: 30, 37

```tsx
function useAnchor(): { left: number; top: number; maxHeight: number } {
  const [anchor, setAnchor] = useState({ left: 12, top: 60, maxHeight: Math.max(MIN_HEIGHT, window.innerHeight - 60 - BOTTOM_GAP) })
  useLayoutEffect(() => {
    const place = () => {
      const button = document.querySelector(`[data-section-tab="${ASSISTANT_SECTION}"]`)
      const box = button?.getBoundingClientRect()
      const left = box === undefined ? 12 : box.right + 10
      const top = box === undefined ? 60 : Math.max(8, box.top - 6)
      setAnchor({ left, top, maxHeight: Math.max(MIN_HEIGHT, window.innerHeight - top - BOTTOM_GAP) })
    }
```

- Что делает: вместе с `left` и `top` hook отдаёт `maxHeight` — высота окна минус `top` карточки и 12 px отступа, не
  меньше 160 px. `place` уже вызывается при mount, на `resize` окна и по `ResizeObserver`, так что предел
  пересчитывается вместе с местом карточки.
- Почему здесь: тикет просит считать предел от `top`, который задаёт `useAnchor`; бриф называет этот hook. Почему
  отступ 12 px и минимум 160 px — not recorded: это выбор implementer-а (отступ — как `left` карточки без sidebar).
- Без него: карточка растёт по тексту item-а без предела, как до тикета.
- Требование: [Что делаем, пункт 1](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#что-делаем)
- Риски и пробелы test-ов: jsdom без layout, поэтому test-ы проверяют число в inline style, а не настоящую высоту
  карточки. В окне ниже 60 + 160 + 12 px карточка всё равно выйдет за край — test-а на это нет.

## 3. Предел стоит на внутренней колонке, а не на внешней карточке

Code: `src/renderer/assistant/AssistantSpeech.tsx:107-109` · key lines: 109

```tsx
          style={{ left: anchor.left, top: anchor.top }}
        >
          <div className="w-asst-say__inner" style={{ maxHeight: anchor.maxHeight }}>
```

- Что делает: `max-height` получает `.w-asst-say__inner` — тот же элемент, который в CSS становится колонкой flex.
- Почему здесь: not recorded в тикете. Из diff: внешний `.w-asst-say` несёт рамку и стрелку `::before`, а колонка,
  у которой есть свой `max-height`, сжимает тело без вложенных flex-контейнеров.
- Без него: предел на внешнем элементе не сжал бы тело внутри `.w-asst-say__inner`.
- Требование: [Что делаем, пункт 2](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#что-делаем)
- Риски и пробелы test-ов: рамка карточки (1 px сверху и снизу) не входит в `max-height`; она входит в 12 px
  отступа.

## 4. Внутренняя часть — колонка flex

Code: `src/renderer/assistant/assistant.css:972-978` · key lines: 974, 975

```css
.w-asst-say__inner {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  overflow: hidden;
}
```

- Что делает: шапка, тело, кнопки item-а и «more» стоят колонкой. Шапка, `.w-asst-actions` карточки и «more»
  получили `flex: none` и держат свою высоту.
- Почему здесь: тикет требует, чтобы шапка, кнопки и «more» оставались видны при любом item-е.
- Без него: при `max-height` и `overflow: hidden` внутренней части низ карточки просто обрезался бы — вместе с
  кнопками.
- Требование: [Что делаем, пункт 2](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#что-делаем)
- Риски и пробелы test-ов: test читает правила `assistant.css` как текст; как браузер их раскладывает, проверит
  только пункт «вручную».

## 5. Сжимается и прокручивается только тело

Code: `src/renderer/assistant/assistant.css:995-999` · key lines: 996, 997

```css
.w-asst-say__body {
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px 2px;
}
```

- Что делает: тело с `min-height: 0` сжимается до места, которое осталось в колонке, и прокручивается.
- Почему здесь: тикет требует, чтобы прокручивалось только тело (`ItemHead` / `ItemMeta` / `ItemSource`).
- Без него: тело не сжимается ниже своего текста, и колонка снова выше предела.
- Требование: [Что делаем, пункт 2](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#что-делаем)
- Риски и пробелы test-ов: тот же test текста `assistant.css`; mutant без `overflow-y: auto` он ловит.

## 6. Тело достижимо с клавиатуры и начинается сверху у каждого item-а

Code: `src/renderer/assistant/AssistantSpeech.tsx:131-135` · key lines: 131

```tsx
                <div key={card.item.id} className="w-asst-say__body" role="group" aria-label="Item details" tabIndex={0}>
                  <ItemHead item={card.item} />
                  <ItemMeta item={card.item} />
                  <ItemSource item={card.item} />
                </div>
```

- Что делает: `tabIndex={0}` делает тело остановкой Tab, и стрелки его прокручивают; `role` и `aria-label` дают ему
  имя. `key` по item-у создаёт новое тело, когда карточка переходит к следующему item-у.
- Почему здесь: тикет требует, чтобы тело было достижимо с клавиатуры. `key` — находка self-check: без него
  следующий item показывался бы с места, куда прокрутили прошлый.
- Без него: тело прокручивается только колесом мыши; следующий item открывается с середины.
- Требование: [Что делаем, пункт 2](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#что-делаем)
- Риски и пробелы test-ов: jsdom не хранит `scrollTop`, поэтому test проверяет, что тело после Like — новый элемент,
  а не саму позицию прокрутки.

## 7. Test держит контракт, на котором стоит раскладка

Code: `test/unit/assistant-speech-card.test.tsx:316-330` · key lines: 316, 321, 329

```tsx
    expect(inner().style.maxHeight).toBe(`${400 - 60 - 12}px`)
    await act(async () => {
      setHeight(300)
      window.dispatchEvent(new Event('resize'))
    })
    expect(inner().style.maxHeight).toBe(`${300 - 60 - 12}px`)

    const say = card() ?? document.body
    const body = within(say).getByRole('group', { name: 'Item details' })
    expect(body.tabIndex).toBe(0)
    expect(within(body).getByText('A question that waits for an answer')).not.toBeNull()
    for (const name of ['Close', 'Open', 'Like', 'Dislike', /Snooze/u, /1 more in Assistant/u]) {
      const button = within(say).getByRole('button', { name })
      expect(body.contains(button), String(name)).toBe(false)
    }
```

- Что делает: окно 400 px, карточка под toolbar (`top` 60): предел 328 px; после resize до 300 px — 228 px. Тело
  находится по роли и имени, в нём заголовок item-а; Close, Open, Like, Dislike, Snooze и «1 more in Assistant» — в
  карточке, но вне тела.
- Почему здесь: тикет называет этот файл и просит проверить контракт style, раз в jsdom нет layout.
- Без него: никакой test не заметил бы, что предел пропал или перестал следовать за окном.
- Требование: [Готово, когда](../issues/246-карточка-assistant-не-уходит-за-край-окна.md#готово-когда)
- Риски и пробелы test-ов: отдельный случай проверяет `top` от кнопки rail (100 px, предел 388 px в окне 500 px).

## 8. Что сознательно не меняли

- Список секции Assistant (`AssistantPanel.tsx`): item там растёт так же, но список лежит в `.w-asst-body` с
  `overflow-y: auto`, и кнопки длинного item-а достижимы прокруткой.
- Ширина, отступы и цвета карточки; перевод `docs/features/ru/assistant.md` (ADR-0088).

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/unit/assistant-speech-card.test.tsx`: до правки exit 1, три новых случая
  красные; после — exit 0, 14 из 14.
- Mutant-ы: предел без вычета `top` — два красных; без слушателя `resize` — один красный; тело без
  `overflow-y: auto` — один красный; тело без `key` — один красный.
- 19 unit test-файлов, которые рендерят `AssistantSpeech`, `AppShell` или item-ы Assistant — exit 0, 654 passed.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate fast не запускался: бриф, на этом Mac он зависает.

## Проверить себя

1. Почему `max-height` поставлен на `.w-asst-say__inner`, а не на `.w-asst-say`?
   Ответ: колонкой flex сделана внутренняя часть; только у контейнера с собственным пределом тело с `min-height: 0`
   сжимается до остатка, а внешняя карточка несёт рамку и стрелку.
   Строки: `src/renderer/assistant/AssistantSpeech.tsx:109-109`
2. Что увидел бы пользователь без `key` на теле после Like на длинном item-е?
   Ответ: следующий item открылся бы с той же позиции прокрутки, что и прошлый, — с середины, без заголовка.
   Строки: `src/renderer/assistant/AssistantSpeech.tsx:131-131`
3. Почему предел пересчитывается при resize без нового слушателя?
   Ответ: его считает та же `place`, что и `top`, а она уже подписана на `resize` окна и на `ResizeObserver`.
   Строки: `src/renderer/assistant/AssistantSpeech.tsx:37-37`
