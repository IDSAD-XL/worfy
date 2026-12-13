# 03 — свежее чтение Limits для Project-а на первом аккаунте спрашивает Limits, а не отвечает сразу

Type: task
Status: claimed 2026-12-13T12:48Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S26-M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `d2e77091b` `refreshAppUsage(maxAgeMs, vendor, projectId)` (`src/main/agent/limits-usage.ts:346`) читает Limits
заново, если они старше `maxAgeMs`: так Autopilot смотрит на свежие числа перед Wave и перед продолжением после ожидания
Limits. Аккаунт берётся у Project-а (`appAccountOf`). Если это не первый аккаунт Vendor-а, чтение идёт через
`AccountRefreshers` (`:348`); первый аккаунт читает основной refresher (`:349`). `AccountRefreshers` первый аккаунт не
ведёт: его `refreshIfOlder` для такого аккаунта отвечает сразу, ничего не читая (`:315`–`:317`).

Выживший mutant S26-M1: в `:348` удалено `&& !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)`. Project
на первом (основном) аккаунте уходит в `AccountRefreshers`, и свежее чтение ничего не делает: решение Autopilot
опирается на числа до 30 минут давности — Run идёт дальше в исчерпанный limit или ждёт дольше нужного.
`test/unit/limits-usage.test.ts` запускает `installLimitsRefresh({})` (`:152`, `:166`) и уже подменяет
`project-limits` так, что Project на первом аккаунте (`appProjectAccountOf` → `<vendor>-first`, `:51`–`:54`), но
`refreshAppUsage` с Project-ом не зовёт никто (единственный вызов `:181` — без него).

## Что делаем

Добавить test в `test/unit/limits-usage.test.ts`, блок «the app's Limits probe and refresher» (`:123`), рядом с test-ом
«installLimitsRefresh outside e2e runs and vitest starts the refresher…» (`:151`, его форма — образец). Новых подмен не
нужно: `appAccountsInUse` уже `[]`, `appProjectAccountOf` уже отвечает `firstVendorAccountId(vendor)`
(`src/shared/vendors/account.ts:99`).

1. `const stop = await installLimitsRefresh({})`; дождаться первой записи (`app.recorded` длины 1), `app.queries` —
   один вопрос.
2. `await refreshAppUsage(0, 'claude', 'p1')` → `app.queries` длины 2 (окна старше 0 мс, основной refresher спросил
   снова).
3. `stop()` в `finally`, как в образце.

С mutant-ом на шаге 2 `app.queries` остаётся длины 1.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/limits-usage.test.ts`: с mutant-ом «удалено
      `&& !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)`» (`src/main/agent/limits-usage.ts:348`)
      красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts`), снимает mutant
      (`git checkout -- src/main/agent/limits-usage.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён (и подмены `:38`–`:60` тоже); остальные test-ы файла и
      `test/unit/limits-accounts.test.ts` зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/limits-usage.test.ts` — критерий 1 (extend: блок «the app's Limits probe and refresher», `:123`; образец `:151`)
- `test/unit/limits-accounts.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/agent/limits-usage.ts` — `AccountRefreshers.refreshIfOlder` (`:315`–`:317`), `refreshAppUsage` (`:346`, выбор аккаунта `:348`).
- `src/shared/vendors/account.ts` — `firstVendorAccountId` (`:99`).
- `test/unit/limits-usage.test.ts` — подмены `limits` и `project-limits` (`:42`–`:54`), блок `:123`, `installLimitsRefresh({})` (`:152`), вызов без Project-а (`:181`).
