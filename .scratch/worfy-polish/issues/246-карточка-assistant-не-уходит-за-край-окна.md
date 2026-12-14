# 246 — Карточка Assistant не уходит за край окна

Type: task
Status: open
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
- [ ] Все существующие unit test-ы, которые рендерят `AssistantSpeech` или item-ы Assistant, зелёные; ни один не
  изменён.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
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
