# 08 — Context Map: popover у кольца context meter, вариант A прототипа, семь цветовых токенов для двух тем

Type: task
Status: claimed 2026-12-04T18:45Z
Branch: worfy-agent-activity/08
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 8; «Решение», пункт 4; «Решения владельца», 2026-12-04, ответ на вопрос 3
(«Давай А»); «Решено советником» («Context Map», «Вид», «Цвета частей»); «Решения по реализации» («Context Map»);
«Решения по test-ам», Seam 3; истории 14–19; «Волны», Wave 2;
[прототип](../../../docs/product/affectui/prototype-agent-activity.html), вариант A; [записка для
Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-agent-activity.md), «Вид»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Context meter показывает кольцо и процент до autocompact (`src/renderer/session/composer/ContextMeter.tsx`).
  Разбивку контекста событию `context` даёт Ticket 07.
- В токенах worfy (`src/renderer/theme/tokens.css`) цветов для графиков нет.
- ADR-0077 требует контраст 3:1 для нетекстовых элементов. В светлой теме у четырёх из семи цветов прототипа контраст с
  фоном popover-а ниже 3:1.

## Что строить

1. Кольцо context meter открывает Context Map — popover kit-а (`src/renderer/theme/kit/Popover.tsx`), щелчком и
   клавишей.
2. Вид — вариант A прототипа:
   - вверху итог: сколько занято, сколько осталось до autocompact, процент и размер окна;
   - под итогом тонкая полоса на всё окно: части по токенам, свободное место до autocompact, заштрихованный запас
     autocompact и отметка порога; между частями зазор 2 px, текста на полосе нет;
   - под полосой список: цвет, имя части, токены, доля. Строка раскрывается в свои файлы и tools. Последняя строка —
     свободное место;
   - строка о том, когда данные обновились: «после последнего ответа».
3. **Цвета частей:** семь новых токенов (`--s1`…`--s7` прототипа) для светлой и тёмной темы, в постоянном порядке:
   Messages, System tools, Memory files, MCP tools, System prompt, Skills, Custom agents. Цвет привязан к части, не к
   месту по размеру. Имена и цифры в списке обязательны: различие только цветом не допускается.
4. **Codex:** popover пишет, что разбивки нет, и показывает итог и размер окна.
5. После compaction popover показывает новое состояние.

## Где в коде

- `src/renderer/session/composer/ContextMeter.tsx` — кольцо context meter
- `src/renderer/theme/kit/Popover.tsx` и `src/renderer/theme/kit/popover.css` — popover kit-а
- `src/renderer/theme/tokens.css` — токены worfy, семь новых цветов
- `docs/product/affectui/prototype-agent-activity.html` — прототип, вариант A (только вид, код не переносится)
- `test/unit/context-meter.test.tsx` — образец component test-ов
- `test/e2e/context-meter.spec.ts` — e2e context meter

## Готово, когда

- [ ] Component test-ы: popover открывается щелчком и клавишей; итог, полоса, список частей с именами, токенами и
      долей; строка раскрывается в свои элементы; последняя строка — свободное место.
- [ ] Component test: Codex Session — строка о том, что разбивки нет, итог и размер окна; popover не пустой.
- [ ] axe без нарушений на открытом popover-е в светлой и тёмной теме; у каждой части есть текстовое имя.
- [ ] Семь токенов есть в обеих темах; цвет части не зависит от её места по размеру (test).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
