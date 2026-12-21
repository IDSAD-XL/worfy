# 03 — свежее чтение Limits для Project-а на первом аккаунте спрашивает Limits, а не отвечает сразу

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts` exit 1 with mutant S26-M1 (first-account check removed), exit 0 without it · mac - · 69d6bd76c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts` exit 1 with mutant A (=== changed to !== in the first-account check), exit 0 without it · mac - · ba6aee3e2
- [ ] Ни один существующий test не изменён (и подмены `:38`–`:60` тоже); остальные test-ы файла и
      `test/unit/limits-accounts.test.ts` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts test/unit/limits-accounts.test.ts` exit 0 · mac - · 69d6bd76c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts test/unit/limits-accounts.test.ts` exit 0, 54 tests · mac - · ba6aee3e2
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/limits-usage.test.ts` — критерий 1 (extend: блок «the app's Limits probe and refresher», `:123`; образец `:151`)
- `test/unit/limits-accounts.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/agent/limits-usage.ts` — `AccountRefreshers.refreshIfOlder` (`:315`–`:317`), `refreshAppUsage` (`:346`, выбор аккаунта `:348`).
- `src/shared/vendors/account.ts` — `firstVendorAccountId` (`:99`).
- `test/unit/limits-usage.test.ts` — подмены `limits` и `project-limits` (`:42`–`:54`), блок `:123`, `installLimitsRefresh({})` (`:152`), вызов без Project-а (`:181`).

## Итог

- Новый test в `test/unit/limits-usage.test.ts:166`, блок «the app's Limits probe and refresher»: refresher
  приложения запущен, первая запись есть, затем `refreshAppUsage(0, 'claude', 'p1')` — Project на первом аккаунте
  (`claude-first` по подмене `project-limits`) спрашивает usage ещё раз, `app.queries` длины 2. Общие подмены файла и
  существующие test-ы не менялись.
- Второй test (`:179`), по замечанию review: на время test-а `vi.spyOn` отвечает для Project-а `p2` аккаунт
  `claude-second`; `refreshAppUsage(0, 'claude', 'p2')` идёт в `AccountRefreshers` — тот ещё раз спрашивает
  `appAccountsInUse`, а основной refresher к SDK не идёт (`app.queries` длины 1).
- Код верен и сейчас: без mutant-ов оба test-а зелёные (exit 0, 54 test-а в `limits-usage` и `limits-accounts`), код
  не менялся.
- Mutant S26-M1 «удалено `&& !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)`»
  (`src/main/agent/limits-usage.ts:348`) — exit 1, красный test первого аккаунта: `app.queries` длины 1.
- Mutant A «`firstVendorAccountId(each) === account` → `!==`» (`:348`) — exit 1, красный test второго аккаунта.
  Раньше он переживал оба файла: `test/unit/limits-accounts.test.ts` зовёт `AccountRefreshers.refreshIfOlder`
  напрямую, не через `refreshAppUsage`.
- Mutant «`return Promise.resolve()` вместо вызова основного refresher-а» (`:349`) — exit 1.
- `pnpm typecheck`, `pnpm lint` — exit 0. `ci-ok` на head PR — ждёт Orchestrator.
- Code story: [stories/03-свежее-чтение-limits-для-project-а-на-первом-аккаунте.md](../stories/03-свежее-чтение-limits-для-project-а-на-первом-аккаунте.md).
