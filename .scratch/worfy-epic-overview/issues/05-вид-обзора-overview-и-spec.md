# 05: Вид обзора на всё окно — шапка, вкладки Overview и Spec, входы с Canvas, из sidebar, Command palette и панели

Type: task
Status: claimed 2026-12-09T02:03Z
Branch: worfy-epic-overview/05
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решение», 1–3; решения владельца («Состав обзора», «Где открывается»,
«Вид — вариант B»); «Решено советником» («Пустые части называются», «Имя»); «Связи с другими Epic-ами»
(`worfy-project-panel`); «Решения по реализации» («Вид»); «Решения по test-ам», Seam 4 и Seam 5; истории 1, 4, 15, 16,
19, 20; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Виды на всё окно — Code story, Changes, Run history; Code story встаёт через `openReturnable`
  (`src/renderer/stories/open.ts`, `src/renderer/session/navigation.ts`), записи видов — `src/renderer/shell/views.tsx`
  (`{ id: 'story', area: 'Code story' }`).
- Двойной щелчок на Canvas обрабатывается только на пустом поле (`src/renderer/canvas/Canvas.tsx:393-397`); по рамке
  Epic-а он ничего не делает. Шапка рамки уже полная (`src/renderer/canvas/epic-layout.ts`), новой кнопки в ней нет.
- Строка Epic-а в sidebar сейчас наводит Canvas на рамку (`src/renderer/shell/sidebar/EpicsSection.tsx`, `onFocus`).
- Панель Project-а группирует In work по Epic-ам (`src/renderer/project-panel/InWork.tsx`); Epic `worfy-project-panel`
  влит, кроме приёмки, — связь «группа Epic-а открывает обзор» добавляет этот Epic (правило «добавляет тот, что пойдёт
  вторым»).
- Закрытые Epic-и лежат на полке Done (`src/renderer/canvas/nodes/DoneShelfNode.tsx`).
- Вид — вариант B [прототипа](../../../docs/product/epic-overview/prototype-epic-overview.html).

## Что строить

1. **Вид «Epic overview»** на всю основную область окна: своя запись в `views.tsx`, вход через `openReturnable`, Esc и
   «Back» возвращают туда, откуда открыли.
2. **Шапка:** тег Epic, имя, title, этап, прогресс, «Spec accepted <дата>», строка источника «read from main · <commit>»
   (Full mode) или «Workflow folder» (Silent mode). Вкладки: Overview, Spec, Tickets, Materials, Work — три последние
   заполняют Ticket-ы 06, 07 и 09, до них вкладка говорит, что пуста.
3. **Overview:** прогресс по волнам, следующий Ticket, последние результаты; справа сводки spec-а, материалов и работы.
4. **Spec:** текст целиком через `Markdown.tsx`, оглавление по разделам `##`, строки шапки spec-а таблицей. Нет
   `spec.md` — так и написано.
5. **Входы:** двойной щелчок по рамке Epic-а (не по Ticket-у внутри рамки и не по пустому полю — там по-прежнему Note);
   строка Epic-а в sidebar (щелчок — как сейчас, вход — отдельным действием строки или двойным щелчком, решает
   implementer и пишет в «Итог»); Command palette «Open epic overview» с выбором Epic-а, в том числе закрытого; рамка,
   развёрнутая с полки Done; группа Epic-а в панели Project-а.
6. Клавиатура и screen reader: вкладки — `Tabs` kit-а (`src/renderer/theme/kit/Tabs.tsx`), оглавление — список ссылок,
   фокус после открытия — на заголовке вида.

## Где в коде

- `src/renderer/epic-overview/` — новая папка вида (имя — предложение): `EpicOverview.tsx`, `open.ts`, `epic-overview.css`
- `src/renderer/shell/views.tsx`, `src/renderer/shell/AppShell.tsx`, `src/renderer/session/navigation.ts`
- `src/renderer/canvas/nodes/EpicFrameNode.tsx`, `src/renderer/canvas/nodes/DoneShelfNode.tsx`, `src/renderer/canvas/Canvas.tsx`
- `src/renderer/shell/sidebar/EpicsSection.tsx`, `src/renderer/palette/commands.ts`, `src/renderer/project-panel/InWork.tsx`
- `src/renderer/markdown/Markdown.tsx`, `src/renderer/theme/kit/Tabs.tsx`
- `test/unit/epic-overview-view.test.tsx` — новый; `test/unit/epics-section-order.test.tsx`,
  `test/unit/epics-section-reading.test.tsx`, `test/unit/epics-section-scope.test.tsx` — прогнать
- `test/e2e/epic-overview.spec.ts` — новый; `scripts/e2e-specs.table.json` — строка для `src/renderer/epic-overview/**`

## Test-ы

- Component test-ы Seam 4: шапка в обоих режимах, вкладки с клавиатуры, оглавление ведёт к разделу, таблица шапки spec-а,
  Epic без `spec.md`, axe без нарушений.
- e2e Seam 5: двойной щелчок по рамке и Command palette открывают обзор, Esc возвращает на Canvas; двойной щелчок по
  пустому полю по-прежнему создаёт Note.

## Готово, когда

- [ ] Component test: шапка Full и Silent mode, «Spec accepted <дата>», строка источника.
- [ ] Component test: вкладки Overview и Spec, оглавление, таблица шапки spec-а, «No spec.md» у Epic-а без spec-а; axe —
      0 нарушений.
- [ ] Component test: вход из sidebar, из панели Project-а и из Command palette для открытого и закрытого Epic-а.
- [ ] e2e `test/e2e/epic-overview.spec.ts`: двойной щелчок по рамке открывает обзор, Esc возвращает; двойной щелчок по
      пустому полю создаёт Note.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
