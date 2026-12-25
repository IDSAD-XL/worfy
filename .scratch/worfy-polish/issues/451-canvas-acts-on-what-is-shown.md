# 451 — Canvas действует только на то, что видно, и показывает то, что открыли

Type: task
Status: claimed 2026-12-25T04:54Z
Blocked by: —
Source: глубокий review Canvas (Opus, Fable), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Фильтр «Show only tag X» включён, человек обводит рамкой видимые Node-ы и жмёт Delete: в Trash уходят и спрятанные, у спрятанного Terminal-а завершается shell. `src/renderer/find/CanvasFind.tsx:146-157` прячет только через CSS, рамка и ⌘A их берут; то же с выделением, сделанным до фильтра (`SelectionToolbar.tsx:90`, `:104`, `:359`, `FocusEntry.tsx:30`). Спрятанный фильтром Node не выделяется, и включение фильтра снимает с него выделение. Все действия, которые идут по выделению, следуют одному правилу. Новый Node, созданный при фильтре, ведёт себя, как сейчас.
2. Клик по Epic-у в Sidebar ничего не показывает, если на экране не Canvas (по умолчанию worfy открывается на чате Orchestrator-а): `sidebar/EpicsSection.tsx:273-278` зовёт только `focusEpic`. Показать Canvas и центрировать Epic, своего Project-а и другого, и когда Canvas ещё не измерен (`sources/epics.ts:777`). Двойной щелчок открывает Epic overview, как сейчас. `app-shell.md` это обещает.
3. Pin и Add tag у выделенного Ticket Node молча ничего не делают, набранный тег пропадает (`SelectionToolbar.tsx:140`, `:165`). Неактивны с tooltip, как Delete; в смешанном выделении действуют на Node-ы Layout. Отказ `ops.apply` из toolbar виден человеку.
4. Session Node перетащили на Ticket (Binding), и в ⌘Z остался шаг «перемещение»: ⇧⌘Z увозит Node в точку броска (`Canvas.tsx:373`, `history.ts:900`, `BindingDrop.tsx:129-155`). Такой бросок в историю не пишется; отказ Binding-а тоже возвращает Node без шага.
5. Enter в адресной строке спящего Browser-а меняет адрес, а страница спит (`BrowserNode.tsx:107`). Будить и открыть адрес, в том числе тот же самый.
6. ⌘V в focus mode кладёт картинку на закрытый Canvas (`ImageDrop.tsx:77-85`): в focus mode не принимать, как клавиши Canvas-а.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления; пункт 1 также для ⌘A, перетаскивания, Pin и focus mode; пункт 2 в e2e, который стартует не на Canvas.
- [ ] Прежние test-ы Canvas зелёные, mutant-ы красные, frame budget не хуже. `docs/features/canvas.md`, `app-shell.md`, `browser.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/`, `src/renderer/find/`, `src/renderer/shell/sidebar/EpicsSection.tsx`
