# 01 — Limits Codex идут по аккаунту Project-а, первый аккаунт Codex — Limits Machine

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S20-M1 и S20-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `171ecb27b` Limits (окна расхода Vendor-а: 5 часов, неделя) хранятся по аккаунту Vendor-а.
`LimitsByAccount` (`src/main/agent/limits.ts:393`) держит tracker на аккаунт; `of(account)` (`:403`) отдаёт tracker
Machine (`this.first`) для первого аккаунта любого Vendor-а и для `null`. «Первый ли это аккаунт» решает
`isFirstAccount` (`:52`): `null`, `undefined` или `firstVendorAccountId(vendor)` любого Vendor-а (`claude-first`,
`codex-first`). Файл Limits — `limitsFileOf` (`:61`): `limits.json` для первого аккаунта. Limits Project-а —
`projectLimitsOf` / `projectLimitsDeps` (`src/main/agent/project-limits.ts:47`, `:52`) через `forAccounts` (`:431`):
`windowsOf(vendor)` (`:434`) берёт tracker аккаунта, который Project назначил этому Vendor-у.

Выживший mutant S20-M1: `windowsOf` берёт `this.first` для любого Vendor-а вместо `this.of(accountOf(vendor))`. Project на
втором аккаунте Codex получает окна первого аккаунта Codex: ожидание Limits у Autopilot, Auto-continue и прогноз старта
планируют по чужому аккаунту. Test «waits for the reset of the window of its Project account»
(`test/contract/limits-accounts.test.ts:155`) проверяет только Claude (`state`), окна Codex по аккаунту не проверяет
никто.

Выживший mutant S20-M2: `isFirstAccount` проверяет только первый id Claude (`VENDOR_IDS.slice(0, 1).some(...)`). Тогда
`codex-first` получает свой пустой tracker, а опрос Codex пишет в `limits.of(null)`. Каждый Project на первом аккаунте
Codex видит свои Limits Codex неизвестными. Test-ы проверяют `limitsFileOf('claude-first')` (`:97`), но не
`codex-first`.

## Что делаем

Добавить test-ы в `test/contract/limits-accounts.test.ts`, рядом с блоком «the Limits wait of an Autopilot run»
(`:154`), по образцу `:155` и `limitsByAccount` (`:51`).

1. S20-M1. `LimitsByAccount` со списком аккаунтов, где есть `codex-first` (`ACCOUNTS`, `:32`) и второй аккаунт Codex
   (id любой, который принимает `vendorAccountIdSchema`, `src/shared/vendors/account.ts:23`). Окна ставятся через
   `setWindows` (`limits.ts:189`): у `limits.of(null)` — `codex` с `five_hour` на 10 %, у второго аккаунта — `codex` с
   `five_hour` на 90 % (форму окон Codex строит `test/unit/limits-usage.test.ts:736`). Затем
   `projectLimitsDeps(limits, (p, v) => (p === 'work' && v === 'codex' ? <второй> : firstVendorAccountId(v))).windows('codex', 'work')`
   — окна на 90 %, а `.windows('codex', 'own')` — на 10 %. С mutant-ом оба — 10 %.
2. S20-M2. `limits.of(firstVendorAccountId('codex'))` — тот же объект, что `limits.of(null)`;
   `limitsFileOf('codex-first')` и `statuslineFileOf('codex-first')` равны `LIMITS_FILE` и `STATUSLINE_FILE`. С
   mutant-ом другой tracker и `limits-codex-first.json`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/limits-accounts.test.ts`: с mutant-ом «`windowsOf` берёт `this.first` для любого
      Vendor-а» (`src/main/agent/limits.ts:434`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` exit 1 with mutant S20-M1 (windowsOf reads this.first), exit 0 without it · mac - · 5c458edcb8164ca78f8a4ab6b20f81d94c8b5100
- [ ] Новый test в `test/contract/limits-accounts.test.ts`: с mutant-ом «`isFirstAccount` проверяет только
      `VENDOR_IDS.slice(0, 1)`» (`src/main/agent/limits.ts:52`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` exit 1 with mutant S20-M2 (isFirstAccount checks VENDOR_IDS.slice(0, 1)), exit 0 without it · mac - · 5c458edcb8164ca78f8a4ab6b20f81d94c8b5100
- [ ] Для каждого из двух mutant-ов исполнитель ставит его в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts`), снимает mutant
      (`git checkout -- src/main/agent/limits.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` exit 1 with S20-M1, exit 1 with S20-M2, exit 0 after git checkout -- src/main/agent/limits.ts · mac - · 5c458edcb8164ca78f8a4ab6b20f81d94c8b5100
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` exit 0, 8 of 8 tests, the 6 existing tests unchanged · mac - · 5c458edcb8164ca78f8a4ab6b20f81d94c8b5100
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/limits-accounts.test.ts` — критерии 1 и 2 (extend: рядом с блоком «the Limits wait of an Autopilot run», `:154`; образец `:155`; `limitsByAccount`, `:51`)

## Где в коде

- `src/main/agent/limits.ts` — `isFirstAccount` (`:52`), `limitsFileOf` (`:61`), `setWindows` (`:189`), `LimitsByAccount` (`:393`), `of` (`:403`), `forAccounts` (`:431`, `windowsOf` на `:434`).
- `src/main/agent/project-limits.ts` — `projectLimitsOf` (`:47`), `projectLimitsDeps` (`:52`).
- `test/contract/limits-accounts.test.ts` — `ACCOUNTS` (`:29`), `limitsByAccount` (`:51`), test файлов первого аккаунта (`:97`), test ожидания Limits (`:155`).

## Итог

Код не менялся: оба новых test-а зелёные на нынешнем коде.

Новые test-ы — блок «the Limits of two Codex accounts» в `test/contract/limits-accounts.test.ts:174`, сразу за блоком
ожидания Limits у Autopilot. Список аккаунтов — `ACCOUNTS` плюс второй аккаунт Codex `codexwork0000example`;
существующий `ACCOUNTS` не тронут.

- Первый test: у tracker-а Machine окна Codex на 10 %, у второго аккаунта Codex — на 90 %. Через `projectLimitsDeps`
  Project `work`, назначивший Codex второй аккаунт, получает 90 %, Project `own` — 10 %.
- Второй test: `limits.of('codex-first')` — тот же tracker, что `limits.of(null)`; `limitsFileOf('codex-first')` и
  `statuslineFileOf('codex-first')` — `limits.json` и `statusline-limits.json`.

Mutant-ы (ставились в своём worktree, снимались `git checkout -- src/main/agent/limits.ts`), команда
`node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts`:

- S20-M1, `windowsOf: (vendor) => this.first.windowsOf(vendor)` (`limits.ts:434`) — exit 1, красный первый test
  (у `work` 10 % вместо 90 %).
- S20-M2, `VENDOR_IDS.slice(0, 1).some(...)` в `isFirstAccount` (`limits.ts:52`) — exit 1, красные оба новых test-а:
  `codex-first` получает свой пустой tracker, и у Project-а `own` окон Codex нет.
- Без mutant-ов — exit 0, 8 из 8.

Не проверено: `ci-ok` на head PR — его ждёт Orchestrator. Gate fast не запускался: по брифу он на этом Mac зависает.
