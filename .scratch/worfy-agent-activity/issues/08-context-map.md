# 08 — Context Map: popover у кольца context meter, вариант A прототипа, семь цветовых токенов для двух тем

Type: task
Status: done 2026-12-04T19:28Z
PR: #2614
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/context-map.test.tsx test/unit/context-meter.test.tsx` exit 0 · mac - · 0eb6e857b73eb6936b7410f7ba8ea15523bcd42e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/context-map.test.tsx test/unit/context-meter.test.tsx` exit 0 · mac - · 6d913fa64fd54d9f40dde658cdaa93cb03d9cbc0
  - evidence: review pass · PR #2614 · - - · 9b1fe46b16271bd74e1a73d5c2ed94084380374c
- [ ] Component test: Codex Session — строка о том, что разбивки нет, итог и размер окна; popover не пустой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/context-map.test.tsx` exit 0 · mac - · 0eb6e857b73eb6936b7410f7ba8ea15523bcd42e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/context-map.test.tsx` exit 0 · mac - · 6d913fa64fd54d9f40dde658cdaa93cb03d9cbc0
  - evidence: review pass · PR #2614 · - - · 9b1fe46b16271bd74e1a73d5c2ed94084380374c
- [ ] axe без нарушений на открытом popover-е в светлой и тёмной теме; у каждой части есть текстовое имя.
  - evidence: review pass · PR #2614 · - - · 9b1fe46b16271bd74e1a73d5c2ed94084380374c
- [ ] Семь токенов есть в обеих темах; цвет части не зависит от её места по размеру (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/context-map.test.tsx` exit 0 · mac - · 0eb6e857b73eb6936b7410f7ba8ea15523bcd42e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/context-map.test.tsx` exit 0 · mac - · 6d913fa64fd54d9f40dde658cdaa93cb03d9cbc0
  - evidence: review pass · PR #2614 · - - · 9b1fe46b16271bd74e1a73d5c2ed94084380374c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 10 unit test files of the touched modules exit 0 (no gate fast by brief) · mac - · 0eb6e857b73eb6936b7410f7ba8ea15523bcd42e
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 6 unit test files of the touched modules exit 0 (no gate fast by brief) · mac - · 6d913fa64fd54d9f40dde658cdaa93cb03d9cbc0
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47405230281/job/145302201394 · ci - · 9b1fe46b16271bd74e1a73d5c2ed94084380374c

## Итог

Кольцо context meter стало кнопкой: щелчок, Enter или Space открывают Context Map — popover kit-а
(`src/renderer/session/ContextMap.tsx`, стили `context-map.css`). Вид — вариант A прототипа: итог, тонкая полоса на
всё окно, список частей, последней строкой свободное место, строка «Updated after the last answer.». Числа и цвета —
`src/renderer/session/context-map.ts`; `ContextMeter.tsx` берёт оттуда и формат токенов. Семь токенов
`--context-messages` … `--context-custom-agents` — в `src/renderer/theme/tokens.css`, светлые и тёмные, значения
палитры прототипа (`--s1`…`--s7`). Component test-ы — `test/unit/context-map.test.tsx`; e2e открывает Context Map
щелчком и Enter и гоняет axe в обеих темах (`test/e2e/context-meter.spec.ts`, только в CI). Для него первый ответ
fixture `test/fixtures/agent-scripts/context-meter.jsonl` получил две части: Messages и Memory files с одним файлом;
итог 16.7K прежний. Абзац «Context Map» — в `docs/features/sessions.md`; русский перевод и Guide — Ticket 10.

Решено по ходу, где Ticket молчит:

- **Без данных Context Map нет.** До первого ответа и после неудачного запроса кольцо — прежний `span` с «no data», а
  не кнопка: показать нечего.
- **Кольцо — native `<button>` вокруг прежнего meter.** Так Enter и Space работают без своего кода. Имя кнопки —
  `Context Map · <то, что говорит meter>`: содержимое кнопки не читается как meter.
- **Клавиша проверена в e2e.** В jsdom Enter не нажимает кнопку, поэтому component test проверяет, что кольцо —
  native `button` в порядке Tab, а нажатие Enter — e2e.
- **Свободное место** — порог autocompact минус занятое, как считает кольцо; итог и полоса показывают то же число.
  Без порога (autocompact off, Codex) — строка `free` Claude Code (`freeTokens`), без неё — остаток окна. Подпись строки:
  «Free before autocompact» или «Free».
- **Итог:** `96.9K used · 70.1K left before autocompact · 58% · window 200K`. Без порога части «left» нет; «autocompact
  off» не пишется: для Codex это было бы неправдой.
- **Autocompact off при присланном пороге** — порога как нет, так же считает и кольцо: без «left», без запаса и
  отметки.
- **За порогом** итог пишет «0 left before autocompact», а заштрихованный запас занимает только остаток окна после
  занятого, чтобы полоса не выходила за окно (ревью, раунд 1).
- **Части с нулём токенов скрыты**, как у самого Claude Code (SDK, `SDKContextUsageCategory`; ревью, раунд 1).
- **Доля** — от занятого (`totalTokens`), как в прототипе; у строки свободного места доли нет.
- **Часть `other`** (незнакомая worfy, ticket 07) — с именем от Claude Code и нейтральным цветом `--text-muted`, после
  семи.
- **Строка раскрывается**, только если у части есть элементы; без них имя — текст, а не кнопка. MCP server
  раскрывается вместе со своими tools, вложенным списком.
- **Полоса скрыта от assistive technology** (`aria-hidden`): она повторяет список, а список называет каждую часть
  текстом. Под полосой — подпись отметки «Autocompact at 167K».
- **Codex** узнаётся по отсутствию разбивки, а не по Vendor: «No breakdown: this Session’s agent reports only the
  total.» Так же выглядит ответ старого Claude Code без `categories`.
- **Штриховка запаса** — `--border-strong`, свободное место — `--border`, отметка порога — `--text-secondary`:
  существующие токены, новых, кроме семи цветов частей, нет.
- **F-SPEC не правился:** Ticket не называет `docs/design/F-SPEC.md`; семь токенов описаны комментарием в
  `tokens.css` и проверены test-ом.
