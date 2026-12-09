# 05: Вид обзора на всё окно — шапка, вкладки Overview и Spec, входы с Canvas, из sidebar, Command palette и панели

Type: task
Status: done 2026-12-09T05:27Z
PR: #2817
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` exit 0 · mac - · 195b9cf90c8a2087226b3c55e8637c2be54c2db1
  - evidence: review pass · PR #2817 · - - · 6fcf2eb545a4122a56386161bb52de62791f577e
- [ ] Component test: вкладки Overview и Spec, оглавление, таблица шапки spec-а, «No spec.md» у Epic-а без spec-а; axe —
      0 нарушений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` exit 0 · mac - · 195b9cf90c8a2087226b3c55e8637c2be54c2db1
  - evidence: review pass · PR #2817 · - - · 6fcf2eb545a4122a56386161bb52de62791f577e
- [ ] Component test: вход из sidebar, из панели Project-а и из Command palette для открытого и закрытого Epic-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` exit 0 · mac - · 195b9cf90c8a2087226b3c55e8637c2be54c2db1
  - evidence: review pass · PR #2817 · - - · 6fcf2eb545a4122a56386161bb52de62791f577e
- [ ] e2e `test/e2e/epic-overview.spec.ts`: двойной щелчок по рамке открывает обзор, Esc возвращает; двойной щелчок по
      пустому полю создаёт Note.
  - evidence: review pass · PR #2817 · - - · 6fcf2eb545a4122a56386161bb52de62791f577e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48221906612/job/148037807967 · ci - · 6fcf2eb545a4122a56386161bb52de62791f577e

## Итог

Вид «Epic overview» — папка `src/renderer/epic-overview/`: `open.ts` (store и `openEpicOverview`, вход через
`openReturnable`), `EpicOverview.tsx` (вид и экран), `spec-text.ts` (чистые помощники: текст spec-а без H1 и строк
шапки, слова заголовка для оглавления, куда ведёт ссылка), `epic-overview.css`. Запись вида — `epic-overview` в
`views.tsx` («Epic overview», без кнопки); `ShellView` в `Toolbar.tsx` и `ReturnableView` в `navigation.ts` получили
новое значение; `AppShell.tsx` держит вид смонтированным, как Code story.

- **Чтение** — только канал Ticket-а 04: `epic.read` при открытии, `epic.watch` на время, пока вид на экране, событие
  `epic.changed` — читать заново, `epic.unwatch` при уходе. Второго reader-а и чтения диска нет.
- **Шапка:** тег Epic, имя, title (без spec-а — имя Epic-а), этап, полоса и «N of M done», «Spec accepted <дата>»,
  строка источника модели («read from main · <commit>» или «Workflow folder»). Пустые части названы: «Spec not
  accepted yet», «No spec.md», «No Tickets yet».
- **Вкладки** — `Tabs` kit-а: Overview, Spec, Tickets, Materials, Work; три последние говорят «Nothing here yet…» до
  Ticket-ов 06, 07 и 09.
- **Overview:** волны (по плану spec-а, иначе по `Blocked by` — и это сказано), следующий Ticket, последние результаты
  (первый абзац через `Markdown.tsx`), справа сводки spec-а, материалов (по видам и «N not found») и работы (PR из
  строк `PR:`, результаты).
- **Spec:** оглавление — список ссылок по разделам `##`; ссылка прокручивает к заголовку и ставит на него фокус.
  Строки шапки spec-а — таблица «Spec header», в тексте их нет. Без `spec.md` — «This Epic has no spec.md.»
- **Ссылки:** `Markdown.tsx` получил необязательный prop `fileLink`. Ссылка на файл открывается только как материал,
  который канал нашёл (`shell.openInEditor` по его пути); не найденный каналом — неактивный текст и «(not found)».
  Без prop-а поведение прежнее.
- **Входы:** двойной щелчок по рамке Epic-а (не по кнопкам шапки; Ticket-ы — отдельные Node-ы, пустое поле — по-прежнему
  Note; рамка, развёрнутая с полки Done, — та же рамка, `DoneShelfNode.tsx` не тронут). Строка Epic-а в sidebar: щелчок —
  как раньше, вход — **двойной щелчок** (решение implementer-а: у кнопки строки нет места для второго действия, а с
  клавиатуры обзор открывает Command palette). Имя Epic-а в группе In work панели Project-а — кнопка. Command palette —
  «Open epic overview», строка на каждый Epic, закрытые тоже; оттуда Esc ведёт на Canvas.
- Esc и «Back» возвращают туда, откуда открыли; фокус после открытия — на заголовке вида.

Test-ы: `test/unit/epic-overview-view.test.tsx` (26); `test/unit/view-registry.test.tsx` — десятый вид в реестре.
e2e `test/e2e/epic-overview.spec.ts` написан, локально не запускался; строка в `scripts/e2e-specs.table.json` для
`src/renderer/epic-overview/**`. Mutant-ы, каждый красный: двойной щелчок по кнопке шапки тоже открывает обзор (1 test),
ссылка «not found» остаётся ссылкой (1), Esc всегда ведёт на Canvas (1).

Раунд 2 (review PR #2817): ссылка текста Epic-а разрешается от папки файла, где она стоит, и сверяется с путём
материала, а не с плоскими списками его имён и файлов: `notes.md` в `issues/01-a.md` больше не открывает `notes.md`
папки Epic-а. Новые test-ы: смена Project-а при открытом обзоре ведёт на Canvas и зовёт `epic.unwatch` старого Epic-а;
старый ответ `epic.read`, пришедший после нового, не перетирает его. Mutant-ы, каждый красный: смена Project-а не уводит
с обзора (1), без проверки `ask !== asked` (1); test ссылки был красным на старом сравнении по спискам (2).

CI PR #2817 (e2e на macOS и Windows): у fixture-а e2e не было `origin/main`, канал верно читал папку Project-а
(«read from the Project folder»), а title строки источника всё равно говорил о коммите main. Исправлено с двух сторон:
title следует тому же источнику, что и строка (коммит main, папка Project-а, Workflow folder — test на каждый, красный
до исправления для папки Project-а); fixture получил локальный bare origin, и обзор в e2e читается с коммита main. Второй красный шаг того же e2e: двойной
щелчок по пустому полю целил правее рамки Epic-а, а рамка шире окна — точка была за правым краем окна, и Playwright
видел, что событие перехватывает `<html>`. Canvas после выхода из обзора виден (screenshot CI); test теперь щёлкает под
левым краем рамки и проверяет, что точка внутри поля.

Вне раздела «Где в коде»: `src/renderer/shell/Toolbar.tsx` (тип `ShellView`), `test/unit/view-registry.test.tsx`
(список видов), `src/renderer/epic-overview/spec-text.ts` (помощники вынесены: правило fast refresh), feature pages
`docs/features/epic-frames.md`, `workflow.md`, `sessions.md`, `app-shell.md`.
