# 262 — Linked machine: одна строка basis маскировки вместо копии на каждый Subagent

Type: chore
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/262
Blocked by: —
Source: max-review 2026-12-21 (Orchestrator) — вердикт VERIFIED по worfy-polish 247–250, Noted (Opus).

Кто: агент. Глубина review — `low`.

## Что происходит

- Для Linked machine (второй компьютер, который смотрит Session этого) `maskedSubagents` берёт `masker.basis` на каждое
  чтение (`src/main/ipc/claude-home.ts:536`), а `basis` каждый раз строит новую строку: `JSON.stringify` таблицы
  маскировки, настроек detector-ов и списка путей (`src/main/agent/session/masking.ts:397-399`).
- `maskEach` кладёт эту строку в запись cache каждого Subagent-а (`src/main/ipc/claude-home.ts:515`) и сравнивает её
  целиком с новой на каждый item (`:510`). Subagent, который не менялся, держит строку того чтения, в котором его
  замаскировали; так в памяти живут копии от многих чтений. В длинной Session с тысячами Subagent-ов — десятки MB и
  сравнение длинных строк на каждый item.
- Ошибки нет: что замаскировано, то верно; цена — память и время.

## Что делаем

1. Держать одну строку basis: запомнить последнюю и отдавать её же, пока новая равна ей (сравнение раз на чтение, не
   на item), или заменить basis коротким hash-ем (SHA-256 той же строки) — выбор в PR, с причиной.
2. Записи cache хранят ссылку на эту одну строку (или hash); сравнение на item — по ссылке или по короткой строке.
3. Поведение то же: Subagent, basis которого не менялся, не маскируется снова; после роста таблицы (`grew`) — как
   сейчас.

## Готово, когда

- [ ] Test: два чтения с одинаковым basis — записи cache держат одну и ту же строку (или hash), Subagent не
  маскируется второй раз.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` exit 0 · mac - · 5bedaa09a9f49cf296adf46d6301835c120bc009
- [ ] Test: basis изменился (другая настройка detector-а) — Subagent маскируется снова.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` exit 0 · mac - · 5bedaa09a9f49cf296adf46d6301835c120bc009
- [ ] Mutant: сравнение basis всегда true — второй test красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` exit 1 with the comparison always true, exit 0 with it restored · mac - · 5bedaa09a9f49cf296adf46d6301835c120bc009
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/link-subagents-patches.test.ts` — повторное чтение не маскирует снова; новый случай на одну строку
  basis.

## Где в коде

- `src/main/ipc/claude-home.ts` — `maskEach`, `maskedSubagents`
- `src/main/agent/session/masking.ts` — `basis`
- `test/contract/link-subagents-patches.test.ts`

## Итог

`HistoryMasker.basis` теперь SHA-256 прежней строки: 64 символа вместо таблицы маскировки целиком. Выбран hash, а не
последняя строка по ссылке:

- «Последняя строка» одна, а таблица у каждой Session своя: при двух просматриваемых Session строки вытесняли бы друг
  друга, и копии вернулись бы. Hash состояния не держит.
- Настоящие значения таблицы больше не лежат в cache рядом с каждым Subagent-ом.

`maskEach` и `maskedSubagents` не менялись: запись cache держит короткую строку, сравнение на item — двух строк по 64
символа. Hash считается один раз на чтение. Что замаскировано, не изменилось: в hash входят те же таблица, настройки
detector-ов и путь.

Mutant-ы, каждый красный, правки откачены: сравнение всегда true; hash без настроек; hash без таблицы; новый hash на
каждое чтение. Gate fast не запускался (правило Wave): полный набор test-ов гоняет CI.
