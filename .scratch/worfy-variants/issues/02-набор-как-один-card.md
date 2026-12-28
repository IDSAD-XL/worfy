# 02: Набор как один Card — три живые рамки рядом

Type: task
Status: open
Blocked by: 08
Source: [spec.md](../spec.md), «Путь человека», 2 и 3; «Размер рамок»; «Что берём готовым и что пишем»; «Слова»; «Не проверено»

Кто: агент. Глубина review — `high` (новый путь чтения файлов Card-а и сообщения её странице). Номера строк — по main `71e350647`. Перед началом прочитай
`## Answer` Ticket-а 08: он мог изменить состав. Образец — [прототип](../prototype/index.html), шаги Making и Compare.

## Что получает человек

Один Node вместо трёх Card-ов. В нём три работающих экрана, общая ширина страницы и тема, кнопка Larger. Готовый вариант открывается сразу и не ждёт остальных.

## Что строить

### 1. Папка набора

| Файл | Что в нём |
|---|---|
| `variants.json` | `version: 1`, `title`, `parts` (от 2 до 6: `id`, `name`), `variants` (ровно три: `key` A, B, C, `name`, `direction`) |
| `data.js` | данные, одни на все страницы |
| `a.html`, `b.html`, `c.html`, позже `d.html` | страницы. Имена заданы кодом, из `variants.json` путь не берётся |
| `index.html` | простой переключатель: ссылки на страницы. Его видят старый worfy, Pinned Card, Results и Library |
| `record.json` | из Ticket-а 01; worfy его здесь не читает |

- `src/shared/variants/set.ts` (новый): zod-схема и типы. Id Part: `^[a-z][a-z0-9-]{0,31}$`, имя до 40 знаков, направление до 160.
- `src/main/variants/set.ts` (новый): читает `variants.json` до 64 КБ. Ссылки на пути проверяются до чтения, как у `index.html` (`src/main/cards/store.ts:199-203`): на Windows
  ссылка на чужой host иначе отдаст ему учётные данные.
- Нет файла, он испорчен или версия незнакома — это обычный Card с `index.html`; причина в log.

### 2. Что узнаёт окно

- `CardInfo` (`src/shared/ipc/cards.ts:18`) получает необязательное `variants`: название, Part-ы и по каждой странице — `ready` (id найденных Part) и `stamp`.
  Старый worfy поле отбрасывает и показывает `index.html`.
- `ready` считает код: ищет `data-variant-part="<id>"` в тексте страницы. Слову агента о готовности не верим. Страница готова, когда найдены все Part.
- **`stamp`** — размер и время изменения страницы вместе с `data.js`. Сегодня любая запись в папку меняет `revision` и перезагружает рамку целиком
  (`src/renderer/canvas/nodes/CardNode.tsx:84`): запись `b.html` стирала бы то, что человек нажал в A. Ключ рамки набора — `stamp` своей страницы, не `revision`.

### 3. Экран

- `CardNode` при `info.variants` рисует `VariantSet`, иначе всё как сейчас. Кадры — те же `CARD_SANDBOX` и `frameUrl`; CSP Card-а не меняется.
- **Making:** в рамке список Part с отметками готовых. **Compare:** страница. Рамки независимы.
- **Ширина страницы** одна на всех: 1200, **800** (по умолчанию), 390. Рамка уменьшает страницу через `transform: scale`, больше 1 не увеличивает.
- **Тема** одна на всех: Auto, Light, Dark — CSS `color-scheme` на рамке. **Проверь первым** в Electron на `worfy-card://`: spec проверил это только в Chromium на файлах.
  Не сработало — остаётся Auto, а причина идёт в «Итог».
- **Larger** — один вариант на весь Node, рядом A, B, C и «All three». Остальные рамки остаются в DOM: их состояние не теряется.
- Ширина, тема и Larger живут в окне и не сохраняются. Node, ушедший с экрана, рамки теряет, как любой Card.
- Размер нового набора: 1560 × 820. Порог zoom 0.4 действует и здесь (`CardNode.tsx:34`). Три рамки одной Card-ы — три записи с одним `cardId`: проверь поиск текста и `card-copies.ts`.
- Компоненты свои: `SegmentedControl` (`src/renderer/theme/primitives.tsx:76`), `Button`. Кнопки доступны с клавиатуры, у рамки `title` вида «A · Board».

### 4. Вопрос странице о Part

В `src/card-runtime/worfy-card.ts` рядом с `card.text` (строка 96) — вопрос окна `variant.parts`. Ответ: ширина и высота окна страницы и по каждой помеченной Part прямоугольник,
видимый текст (до 20 000 знаков на Part) и список кнопок и полей (до 200: роль и имя). Схема ответа — в `src/shared/cards/bridge.ts`; `CardBridge` получает
метод `variantParts(window)`. Нужен Ticket-ам 03, 04 и 06. Функция уходит в страницу текстом: без import-ов и без закрывающего тега `script`.

### 5. Skill и слова

- `harness/skills/variants/`: при worfy с этим Ticket-ом skill создаёт один Card 1560 × 820 с папкой из таблицы. Признак — раздел «Variant set» в
  `src/main/mcp/agent-instructions.md`, его добавляет этот Ticket. Нет раздела — три Card-а, как в 01.
- CONTEXT.md: Variant, Variant set, Part, Mix и строка _Avoid_ из spec-а.
- ADR «Variant set — это Card с `variants.json`»: номер — следующий свободный на свежем main (сейчас последний 0129), их берут и другие Epic-и.
- `docs/features/cards.md`: короткий раздел; отдельную страницу пишет Ticket 07.

## Чего здесь нет

Выбора и прокрутки вместе (03), D (04), Stop, доли Limits и Ask (06). Нового вида Node-а и новых прав Card-а.

## Где в коде

- Новые: `src/shared/variants/set.ts`, `src/main/variants/set.ts`, `src/renderer/variants/VariantSet.tsx`, `VariantFrame.tsx`, `variants.css`
- `src/main/cards/store.ts:189` (`info`), `src/shared/ipc/cards.ts`, `src/renderer/canvas/nodes/CardNode.tsx`, `src/renderer/canvas/card-bridge.ts`,
  `src/shared/cards/bridge.ts`, `src/card-runtime/worfy-card.ts`
- Ticket-ы 03–06 меняют `VariantSet.tsx`: держи его тонким, рамку и шапку — отдельными компонентами.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Contract test `test/contract/variant-set.test.ts`: верный набор; испорченный JSON, версия 2, две страницы, семь Part — обычный Card; ссылка на чужой host (правила `path.win32`) не прочитана.
- [ ] Contract test: запись `b.html` меняет `stamp` только у B; запись `data.js` — у всех трёх.
- [ ] Contract test: `ready` берётся из текста страницы; половина Part — страница не готова.
- [ ] Component test: готовая A показана, пока B и C в Making; после записи `b.html` элемент рамки A тот же; Larger и обратно не меняет элементы рамок.
- [ ] Unit test `variant.parts`: прямоугольники, текст, кнопки; пределы 20 000 и 200; испорченный ответ отброшен.
- [ ] E2E `test/e2e/variants.spec.ts`: три страницы одного Card-а открыты вместе, щелчок в одной не меняет другие, тема Dark видна странице; `index.html` открывается без `variants.json`.
- [ ] Снимки в обеих темах, на широком и узком Node посмотрены и сравнены с прототипом.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
