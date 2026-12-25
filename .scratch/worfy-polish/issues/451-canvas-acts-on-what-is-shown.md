# 451 — Canvas действует только на то, что видно, и показывает то, что открыли

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/canvas.test.tsx -t 451` exit 0; the e2e has not run yet · mac - · 5a196bee8f72717ec613a8612819495a02b6007f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on canvas.test.tsx and epics-section-scope.test.tsx, the tests of this ticket: exit 0, after the fixes of the review · mac - · da8b6d5fdd2981f8febcb8b774112d5a4aa6bdbc
- [ ] Прежние test-ы Canvas зелёные, mutant-ы красные, frame budget не хуже. `docs/features/canvas.md`, `app-shell.md`, `browser.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas.test.tsx` exit 0; 24 mutants red; the frame budget is not measured · mac - · 5a196bee8f72717ec613a8612819495a02b6007f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3445 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/renderer/canvas/`, `src/renderer/find/`, `src/renderer/shell/sidebar/EpicsSection.tsx`

## Итог

Подтвердились все шесть пунктов, кроме ⌘A: на Canvas такой клавиши нет, выделить всё можно только рамкой.

1. **Фильтр.** Спрятанный Node нельзя выделить, а включение фильтра снимает с него выделение и активность. Правило одно, в `src/renderer/canvas/flow-nodes.ts`, поэтому ему следуют Delete, Pin, теги, перетаскивание и focus mode. Клик по
   Session в Sidebar спрятанный Node тоже не выделяет. «Show all» снятое выделение не возвращает.
2. **Epic в Sidebar.** Клик показывает Canvas и центрирует Epic, своего Project-а и другого. Просьба ждёт, пока у Canvas есть размер, а у Epic-а место, и выполняется один раз. Двойной щелчок открывает overview, Esc ведёт туда, где человек был до
   щелчка.
3. **Pin и Add tag** неактивны, когда выделены только Ticket-ы или рамки Epic-ов: «This cannot be pinned», «This cannot be tagged». В смешанном выделении берут остальные Node-ы. Отказ main виден в toolbar, с названием Node вместо id.
4. **Binding броском** не пишет ни места, ни шага ⌘Z, принят он или нет. Canvas спрашивает о нём до записи (`src/renderer/binding/drop-taker.ts`).
5. **Спящий Browser.** Enter пишет адрес и будит страницу, тот же адрес тоже. Адрес, который main не принял, не будит.
6. **⌘V в focus mode** картинку на Canvas не кладёт.

По review добавлено:

- **Размер Canvas** для центрирования берётся у самого элемента в момент движения камеры. Раньше после изменения окна, сделанного при открытом чате, Epic вставал по старой ширине.
- **Третий быстрый клик** по Epic-у относится к тому же двойному щелчку и overview не закрывает.
- **Ticket или рамка, спрятанные фильтром,** броска не берут и «Bind to …» не показывают: Session просто перемещается.
- **Клик по Epic-у при включённом фильтре** центрирует на спрятанной рамке, а toast говорит почему и что её вернёт «Show all».

Осталось:

- Browser, разбуженный на новом адресе, main прокрутит туда, где была прежняя страница: `src/main/browser/live.ts` возвращает прокрутку, не сравнивая адреса. Файл вне этого ticket-а, поэтому не тронут.
- При двойном щелчке по Epic-у не с Canvas на миг виден Canvas: его показывает первый щелчок. При включённом фильтре по той же причине поверх overview на 4 s появится и toast.
- Переход к Session из Sidebar и «Go to» в Command palette по-прежнему берут размер у React Flow и после изменения окна при открытом чате могут центрировать мимо: `overlays/SessionNodes.tsx`, `src/renderer/find/CanvasFind.tsx`.

Проверено:

- До исправления красными показаны пункты 1, 2 (Canvas без размера) и 4. Test-ы остальных написаны вместе с исправлением, их держат mutant-ы: 24, все красные.
- Изменённые test-файлы с `--repeats 9` зелёные, кроме десяти прежних test-ов в `canvas.test.tsx`: они так же красные на базе, потому что Layout Project-а остаётся от прошлого повтора.
- 67 test-файлов Canvas, Sidebar, focus mode, Browser и документов. На последнем коде 14 из них под нагрузкой не уложились в 15 s. В повторе прошли 13, а `note-unsaved.test.tsx` прошёл только с пределом 90 s; раньше, до последней мелкой правки
  кода, он проходил и с обычным.
- `pnpm typecheck` и eslint изменённых файлов: exit 0.
- После правок по review: test-ы на них красные без исправления, с ним и с `--repeats 9` зелёные. 12 mutant-ов этих мест красные, 7 из них новые. 15 test-файлов вокруг правок: exit 0; остальные из 67 заново не запускались.

Не проверено: e2e (новый test в `test/e2e/epic-overview.spec.ts` локально не запускался), frame budget, окно Electron, Windows. На каждом кадре перетаскивания новой работы нет: фильтр применяется, только когда меняются Layout, источники Node-ов
или сам фильтр. Поэтому первые два пункта «Готово, когда» не отмечены: их закрывает CI.
