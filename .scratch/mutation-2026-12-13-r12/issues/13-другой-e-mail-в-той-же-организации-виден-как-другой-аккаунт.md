# 13 — Вход другим e-mail в той же организации виден как другой аккаунт

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка SX-1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `171ecb27b` раздел Vendors в Settings показывает для каждого аккаунта Vendor-а (папки аккаунта Claude Code),
кто в нём сейчас вошёл. `AccountItem` (`src/renderer/settings/VendorsSection.tsx:119`) сравнивает живой вход с
подтверждённым входом аккаунта через `sameSignIn` (`:92`, вызов на `:179`): один вход — это тот же e-mail без учёта
регистра и пробелов **и** та же организация (`:93`). Если вход другой, строка аккаунта получает
`data-state="other-account"` (`:182`) и текст «Signed in as another account: <e-mail · организация>» (`:191`).

Выживший mutant SX-1 (его нашёл review PR #3031 Ticket-а `mutation-2026-12-13-r11/05`): часть про e-mail
(`a.email.trim().toLowerCase() === b.email.trim().toLowerCase() &&`) удалена. Папка аккаунта, в которой вошли другим
e-mail той же организации, показывает «Signed in», а не «Signed in as another account». Session-ы этого аккаунта идут
под чужим человеком без предупреждения. Test «a folder signed in as someone else than the account is said so»
(`test/unit/settings-vendor-accounts.test.tsx:151`) меняет e-mail и организацию вместе (`other@example.com` в
`Example Labs` против `WORK_SIGN_IN`, `:21`, — `dana.rivers@example.com` в `Example Org`), поэтому сравнение e-mail
по отдельности не проверяет никто. Ticket r11/05 добавляет test на организацию при том же e-mail; этот Ticket —
зеркальный случай.

## Что делаем

Добавить test в `test/unit/settings-vendor-accounts.test.tsx`, блок «a Vendor with two accounts» (`:130`), рядом с
`:151` и с test-ом Ticket-а r11/05. Проверка — через то, что видит человек: строка аккаунта и её текст.

1. `preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: { signedIn: true, signIn: { email: 'other@example.com', organization: 'Example Org' }, plan: 'Claude Team' } })`
   (`preload`, `:47`) — другой e-mail, та же организация, что у `WORK`.
2. `await renderSection()` (`:103`), `const work = await accountRow(WORK.id)` (`:111`).
3. Текст `vendor-account-state` строки — «Signed in as another account: other@example.com · Example Org»,
   `work.dataset.state` — `other-account`.

С mutant-ом на шаге 3 строка показывает `signed-in`.

Волна 2: этот test-файл дописывает открытый PR #3031 (Ticket r11/05), в тот же блок. Ticket начинается, когда PR #3031
придёт на main, и пишет test рядом с его test-ом.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/settings-vendor-accounts.test.tsx`: с mutant-ом «удалено
      `a.email.trim().toLowerCase() === b.email.trim().toLowerCase() &&`»
      (`src/renderer/settings/VendorsSection.tsx:93`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/settings-vendor-accounts.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/settings/VendorsSection.tsx`) и записывает оба exit code как
      evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/settings-vendor-accounts.test.tsx` — критерий 1 (extend: блок «a Vendor with two accounts», `:130`; образец `:151`)

## Где в коде

- `src/renderer/settings/VendorsSection.tsx` — `sameSignIn` (`:92`, e-mail и организация на `:93`), `AccountItem` (`:119`), сравнение входов (`:179`), `data-state` (`:182`), строка «Signed in as another account» (`:191`).
- `test/unit/settings-vendor-accounts.test.tsx` — `WORK_SIGN_IN` (`:21`), `preload` (`:47`), `SIGNED_IN_PERSONAL` (`:101`), `renderSection` (`:103`), `accountRow` (`:111`), test другого входа (`:151`).
