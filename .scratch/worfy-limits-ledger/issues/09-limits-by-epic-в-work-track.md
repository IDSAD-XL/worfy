# 09: «Limits by Epic» в Work track

Type: task
Status: done 2026-11-30T15:22Z
PR: #2440
Branch: worfy-limits-ledger/09
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 09; «Решение», «Где это видно», 2; «Как пользователь этим пользуется», шаги
1–3; «Экран»; «Решения по реализации» («Run history и Work track»); «Решения по test-ам», Seam 3; «Риски» («Прошлые
недели по нынешнему `k`»); «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Work track (кнопка Runs, в footer по умолчанию, `docs/features/work-track.md:15`) показывает «Hours by Epic»
  (`src/renderer/work-track/SummaryRow.tsx:38`) за Day, Week или Month и панель Span-а (`SpanPanel.tsx`). Доли Limits
  там нет.

## Что строить

- `SummaryRow.tsx`: рядом с «Hours by Epic» — «Limits by Epic · estimate from tokens» с полосами `≈N%` и итогом периода
  «≈41% of the week · cache losses ≈6%». Работа без Epic-а — `—`, последней, как у часов.
- Щелчок по итогу открывает панель периода `LimitsPanel.tsx`: заголовок «Where the Limits went · <период> · estimate
  from tokens at this window's rate (week at N%)», вкладки Tickets, Roles, Rounds, Models, Vendors, Cache losses; строка
  «Other Projects on this Machine» без имён (решение владельца 2026-11-28, Q7 (а)). Во вкладке Roles — та же подсказка
  про Eco mode, что в Run history (Q6 (а)).
- Панель Span-а: token-ы, доля чтения из cache и оценка доли.
- Без оценки — token-ы и «not enough data yet» с причиной. Тексты UI — английские (ADR-0074).

## Где в коде

- `src/renderer/work-track/SummaryRow.tsx`
- `src/renderer/work-track/LimitsPanel.tsx` (новый, имя — предложение)
- `src/renderer/work-track/SpanPanel.tsx`
- `src/renderer/work-track/store.ts`, `src/renderer/work-track/work-track.css`
- `test/unit/work-track-panel.test.tsx`, `test/e2e/work-track.spec.ts`

## Test-ы

- Unit test-ы: «Limits by Epic» и итог периода; панель периода с вкладками и Vendors; строка чужих Project-ов без имён;
  панель Span-а с token-ами и долей чтения из cache; без оценки — token-ы.
- e2e: fixture-транскрипты двух Epic-ов и `limits.json` — «Limits by Epic» и панель периода видны.
- Сначала падающий test: красный до изменений, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] Work track показывает «Limits by Epic» и итог периода рядом с «Hours by Epic».
  - evidence: test-run pass · `pnpm test test/unit/work-track-panel.test.tsx` exit 0 · mac - · 8ca4281a189fc9e5f0010a5e4e19c7acf6acacdb
  - evidence: test-run pass · `pnpm test test/unit/work-track-panel.test.tsx` exit 0 · mac - · 37f7c8610e888ecb40db6183ac20144415403393
  - evidence: review pass · PR #2440 · - - · cfa207f8ab74194c42a8cc0f98b7fa85475517ff
- [ ] Панель периода — вкладки Tickets, Roles, Rounds, Models, Vendors, Cache losses; панель Span-а — token-ы, доля
      чтения из cache и оценка.
  - evidence: test-run pass · `pnpm test test/unit/work-track-panel.test.tsx` exit 0 · mac - · 8ca4281a189fc9e5f0010a5e4e19c7acf6acacdb
  - evidence: test-run pass · `pnpm test test/unit/work-track-panel.test.tsx test/unit/usage-cache-loss.test.ts` exit 0 · mac - · 37f7c8610e888ecb40db6183ac20144415403393
  - evidence: review pass · PR #2440 · - - · cfa207f8ab74194c42a8cc0f98b7fa85475517ff
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 8ca4281a189fc9e5f0010a5e4e19c7acf6acacdb
  - evidence: gate pass · `gate fast` exit 0 · mac - · 37f7c8610e888ecb40db6183ac20144415403393
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46445627656/job/141951591923 · ci - · cfa207f8ab74194c42a8cc0f98b7fa85475517ff

## Итог

- **Сводка периода** (`SummaryRow.tsx`). Рядом с «Hours by Epic» — «Limits by Epic · estimate from tokens»: доля недели
  каждого Epic-а Project-а за период (`≈18%`, `≈9.0%`), тяжёлые первыми, до четырёх в двух колонках, остальные — `+N`;
  работа без Epic-а — `—`, последней, как у часов. Итог периода — кнопка «≈32% of the week · cache losses ≈3.0%». Итог —
  доля этого Project-а: строка «Other Projects on this Machine» — строка учёта, но не Epic этого Project-а, поэтому её
  доля названа в tooltip-е итога и показана в панели. Без оценки — token-ы у полос, итог «N tokens · not enough data
  yet», причина (`calibration.why`) — в tooltip-е.
- **Панель периода** (`LimitsPanel.tsx`, новый). Щелчок по итогу открывает её под сводкой: «Where the Limits went ·
  <период> · estimate from tokens at this window's rate (week at N%)», вкладки Tickets, Roles, Rounds, Models, Vendors,
  Cache losses (kit `Tabs`). У строки — полоса, доля, token-ы и доля чтения из cache; доллары — только в tooltip-е,
  «API-equivalent» (Q2). Чужие Project-ы — одна строка без имён, как её отдаёт учёт (Q7). Во вкладке Roles — подсказка
  про Eco mode, текст со ссылкой Modes (`openOrchestratorModes`, Q6). Cache losses — причины с потерями: число,
  переписанные token-ы, доля. Без оценки — «tokens only» в заголовке и строка «Not enough data yet: <причина>». Esc и ✕
  закрывают; Esc при открытой панели не уводит на Canvas.
- **Панель Span-а** (`SpanPanel.tsx`). Под таблицей — Tokens, Read from cache, Share of the week. Учёт режет по Run-у,
  Ticket-у и Session, а не по Span-у, поэтому строка над ними говорит, чьи это token-ы: Run и его Wave — Run-а; Span с
  Epic-ом и Ticket-ом — Ticket-а в периоде; прочее — Session в периоде; у gate run-а их нет. Run Codex — «no share»
  (оценка Run-а null только у Codex, правило Ticket-а 07 не менялось); без калибровки — «not enough data yet» с причиной
  в tooltip-е.
- **Store** (`store.ts`). `ledger.read` за период читается рядом с `workTrack.read`, ответ приходит сам по себе — часы
  не ждут token-ов; смена периода или Project-а сбрасывает его. Здесь же — тексты долей и token-ов (`percentText`,
  `tokensText`, `shareOfWeight` = `shareOf` из `share-estimate.mjs`): lint (`react-refresh/only-export-components`) не
  даёт экспортировать их из файла компонента.
- **Сначала падающий test.** Шесть новых test-ов `test/unit/work-track-panel.test.tsx` до изменений кода: 6 failed,
  10 passed (exit 1); после — 16 passed.
- **e2e** (`test/e2e/work-track.spec.ts`, четвёртый test): журналы двух Run-ов (`worfy-alpha`, `worfy-beta`) с Wave
  Session-ами, их fixture-транскрипты и Session вне Run-а, `limits.json` с неделей на 40 %; канал `ledger.read`
  настоящий. Локально не запускался (правило владельца): вердикт — CI.
- Страница `docs/features/work-track.md` дополнена (сводка, панель периода, панель Span-а, модули, test-ы); перевод
  `docs/features/ru/` — Ticket 13.
- **Раунд 2 (ревью PR #2440, REJECTED).** Работа Codex (token-ы без веса: учёт взвешивает только ответы Claude) больше
  не показывает `≈0%` и «$0.00 API-equivalent»: строки вкладок — `—` и tooltip «no share: Codex responses are not
  weighed», Epic только Codex в сводке — свои token-ы, итог периода только Codex — token-ы; панель Span-а — «no share»
  у Session, Ticket-а и Run-а Codex, раньше проверки калибровки. `lossCostOf` (`src/shared/usage/cache-loss.ts`) даёт 0
  у записи другого Vendor-а: потеря Codex остаётся в token-ах, но не дорожает по ценам Claude. Новые test-ы: Session
  и Ticket Codex в панели Span-а, Epic только Codex, `—` последним при весе больше, чем у Epic-а, `+N` после четырёх
  Epic-ов, ответ старого периода выброшен и учёт сброшен при смене периода, ссылка Modes зовёт `openOrchestratorModes`,
  цена 0 у потери Codex. Mutation testing: 8 мутантов, все убиты.
