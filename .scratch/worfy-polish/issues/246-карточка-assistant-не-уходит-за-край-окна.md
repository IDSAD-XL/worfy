# 246 — Карточка Assistant не уходит за край окна

Type: task
Status: done 2026-12-15T22:03Z
PR: #3106
Branch: worfy-polish/246
Blocked by: —
Source: сообщение владельца 2026-12-14 со снимком экрана.

Кто: агент. Глубина review — `low`.

## Что происходит

- Speech card Assistant-а (`.w-asst-say`, `src/renderer/assistant/AssistantSpeech.tsx`, CSS
  `src/renderer/assistant/assistant.css`) стоит `position: fixed` рядом с кнопкой Assistant на rail (`useAnchor`):
  её `top` — верх кнопки, а высота ничем не ограничена.
- Item с длинным текстом (например, «Needs my answer», чей summary занимает ~30 строк) делает карточку выше окна.
  Её низ — кнопки item-а (`ItemActions`: Open, Prepare, Snooze, like, dislike) и кнопка «N more in Assistant» —
  уходит за нижний край окна. Их не видно и до них не дотянуться: карточка не прокручивается.

## Что делаем

1. Высота карточки — не больше высоты окна минус её `top` и отступ снизу. Предел считается там же, где `top`
   (`useAnchor`), и пересчитывается при resize окна.
2. Шапка (Assistant, Urgent, Close), кнопки item-а и кнопка «more» всегда видны. Если всё не помещается, прокручивается
   только тело (`ItemHead` / `ItemMeta` / `ItemSource`): `overflow-y: auto`, тело достижимо с клавиатуры (Tab), чтобы
   его можно было прокрутить стрелками.
3. Остальной вид карточки не меняется.
4. Проверить тот же item в списке секции Assistant (`AssistantPanel.tsx`): нет ли там такого же неограниченного
   роста. Если есть и это не то же CSS-правило — сказать в «Итог», не чинить здесь.

## Готово, когда

- [ ] Новый test в `test/unit/assistant-speech-card.test.tsx` красный до правки и зелёный после: карточка с длинным
  item-ом в низком окне держит кнопки item-а и «more» в карточке вне прокручиваемого тела, тело — scroll container
  с `tabIndex` 0, а `max-height` карточки равен высоте окна минус её `top` и отступ и пересчитывается при resize.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-speech-card.test.tsx` exit 0 (14 passed; before the fix 3 new cases failed, exit 1: empty max-height, no flex column in assistant.css) · mac - · f1a94c1e5d2e780a42f30b38816ebb721b0e8532
- [ ] Все существующие unit test-ы, которые рендерят `AssistantSpeech` или item-ы Assistant, зелёные; ни один не
  изменён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 19 files that render AssistantSpeech, AppShell or the Assistant items (assistant-speech-card, assistant-speech, assistant-panel, assistant-offer, shell, focus-mode, settings-dialog and others) exit 0, 654 passed; only added cases · mac - · f1a94c1e5d2e780a42f30b38816ebb721b0e8532
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · f1a94c1e5d2e780a42f30b38816ebb721b0e8532
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: на Mac владельца длинный item Assistant показывает карточку, которая помещается в окно, и её кнопки
  видны.

## Тесты

- `test/unit/assistant-speech-card.test.tsx`: item с длинным `why` (нейтральный текст fixture), `window.innerHeight`
  400, затем resize до 300; кнопка Assistant на rail с `getBoundingClientRect` задаёт `top`. Проверки: `max-height`
  карточки (inline style) = `innerHeight − top − отступ` и обновляется после `resize`; тело — элемент с `tabIndex` 0,
  в нём заголовок item-а, а Open / Snooze / «N more» вне его; правила `assistant.css` делают внутреннюю часть колонкой
  flex, тело — `overflow-y: auto` с `min-height: 0`. Ещё один случай: после Like карточка переходит к следующему
  item-у, и тело — новый элемент (`key` по item-у), чтобы следующий item начинался сверху, а не с места прокрутки
  прошлого.
- Остальные: `test/unit/assistant-speech.test.tsx`, `test/unit/assistant-panel.test.tsx`, `test/unit/shell.test.tsx`
  и прочие файлы, которые импортируют `AssistantSpeech` или `AppShell`.

## Где в коде

- `src/renderer/assistant/AssistantSpeech.tsx` — `useAnchor`, разметка `.w-asst-say`
- `src/renderer/assistant/assistant.css` — правила `.w-asst-say*`
- `test/unit/assistant-speech-card.test.tsx`
- `docs/features/assistant.md` — раздел о speech card: строка о длинном item-е

## Итог

- `useAnchor` в `AssistantSpeech.tsx` считает вместе с `top` ещё `maxHeight` = `window.innerHeight − top − 12`
  (12 px — отступ до нижнего края окна, рамка карточки в 1 px входит в него), не меньше 160 px. Пересчёт — там же, где
  `top`: при mount, на `resize` окна и по `ResizeObserver` на `body`. Значение стоит inline на `.w-asst-say__inner`.
- `assistant.css`: `.w-asst-say__inner` — колонка flex; шапка, `.w-asst-actions` карточки и «more» — `flex: none`;
  тело `.w-asst-say__body` — `min-height: 0; overflow-y: auto`. Так при длинном item-е сжимается и прокручивается
  только тело, а шапка (Assistant, Urgent, Close), кнопки item-а и «N more in Assistant» остаются в окне. Остальной вид
  не менялся: те же отступы, ширина, цвета.
- Тело — `role="group"`, `aria-label="Item details"`, `tabIndex={0}`: Tab доходит до него, стрелки его прокручивают
  (как список `ShortcutsOverlay`, с тем же `eslint-disable` правила `jsx-a11y/no-noninteractive-tabindex`). Тело
  получает `key` по item-у: когда карточка переходит к следующему item-у, он начинается сверху, а не с места, куда
  прокрутили прошлый.
- Test-ы в `test/unit/assistant-speech-card.test.tsx` (4 новых случая): до правки три из них красные (exit 1: пустой
  `max-height`, нет колонки flex в `assistant.css`), после — 14 из 14 зелёные. Mutant-ы: `maxHeight` без вычета `top` —
  красные два случая; без слушателя `resize` — красный случай с resize (`328px` вместо `228px`); тело без
  `overflow-y: auto` — красный случай с `assistant.css`; тело без `key` — красный случай перехода к следующему item-у.
- Список секции Assistant (`AssistantPanel.tsx`, `ItemCard`) такой проблемы не имеет: item там тоже растёт по высоте
  текста, но весь список лежит в `.w-asst-body` с `overflow-y: auto`, поэтому кнопки длинного item-а достижимы
  прокруткой. Это другое CSS-правило, здесь не тронуто.
- `docs/features/assistant.md`: одна строка о длинном item-е в разделе о speech card; перевод `docs/features/ru/` не
  правился (ADR-0088).
- Gate fast не запускался (бриф: на этом Mac он зависает). Проверено 19 unit test-файлами, которые рендерят
  `AssistantSpeech`, `AppShell` или item-ы Assistant (exit 0, 654 passed), `pnpm typecheck` и `pnpm lint` (exit 0).
  Как карточка выглядит в настоящем окне, не проверено: jsdom без layout, приложение не запускалось — это пункт
  «вручную».
