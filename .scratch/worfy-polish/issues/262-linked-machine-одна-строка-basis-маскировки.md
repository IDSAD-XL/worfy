# 262 — Linked machine: одна строка basis маскировки вместо копии на каждый Subagent

Type: chore
Status: claimed 2026-12-22T04:40Z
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
- [ ] Test: basis изменился (другая настройка detector-а) — Subagent маскируется снова.
- [ ] Mutant: сравнение basis всегда true — второй test красный.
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

Заполняется при закрытии.
