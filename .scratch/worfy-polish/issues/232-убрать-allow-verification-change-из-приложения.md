# 232 — Убрать «Allow verification change» и поле Verification paths из приложения

Type: task
Status: claimed 2026-12-07T10:47Z
Branch: worfy-polish/232
Blocked by: None — can start immediately
Source: owner decision 2026-12-07

Кто: агент. Глубина review — `medium`. Merge — после ticket 231 (сначала `land` перестаёт ждать отметку `owner`,
потом из приложения уходит кнопка, которая её пишет).

## Что происходит

Владелец 2026-12-07 убрал функцию путей проверки целиком (ticket 231 убирает её из Harness). В приложении от неё
остаются:

- Кнопка «Allow verification change» в виде PR (`src/renderer/pr-inbox/VerificationChange.tsx`): читает
  `land --verification <N>` и по щелчку пишет commit status `owner` на head (`src/main/github/owner-mark.ts`, IPC
  `prInboxVerification` и `prInboxAllowVerification`).
- Поле «Verification paths» в редакторе Profile-а (`EditProfile.tsx`, `profile-fields.ts`, `ProfileFields.tsx`) и
  его чтение и запись (`src/main/workflow/profile.ts`, `src/main/ipc/profile-edit.ts`, `src/shared/ipc/profile-edit.ts`).
- Подписи отказов guard-а `verification-path*` и `ticket-trail-edit` в Flight Recorder и Run history
  (`src/shared/autopilot/guard-deny.ts`).

## Что строить

1. Удалить кнопку, `owner-mark.ts`, оба IPC-канала и их схемы; вид PR без неё.
2. Удалить поле «Verification paths» из редактора Profile-а и его чтение/запись в main. Profile, где поле ещё
   записано, открывается и сохраняется без ошибки; сохранение не теряет остальные поля.
3. Подписи отказов: старые записи journal-а с `verification-path*` и `ticket-trail-edit` показываются читаемо (общей
   подписью неизвестного правила или своей) — не ошибкой. Новых таких записей больше не будет.
4. Test-ы: удалить test-ы удалённого, поправить остальные (раздел «Где в коде»).
5. `docs/features` (en и ru): убрать кнопку и поле из страниц, где они описаны.

## Где в коде

- `src/main/github/owner-mark.ts` — удалить
- `src/renderer/pr-inbox/VerificationChange.tsx` — удалить
- `src/renderer/pr-inbox/PrInboxView.tsx`
- `src/main/ipc/pr-inbox.ts`
- `src/shared/ipc/pr-inbox.ts`
- `src/main/workflow/profile.ts`
- `src/main/ipc/profile-edit.ts`
- `src/shared/ipc/profile-edit.ts`
- `src/renderer/projects/EditProfile.tsx`
- `src/renderer/projects/profile-fields.ts`
- `src/renderer/projects/ProfileFields.tsx`
- `src/shared/autopilot/guard-deny.ts`
- `src/main/autopilot/journal.ts` — только комментарий-пример
- `test/unit/owner-mark.test.ts` — удалить
- `test/unit/pr-inbox-verification.test.tsx` — удалить
- `test/unit/profile-fields-verification.test.tsx` — удалить
- `test/unit/pr-inbox-view.test.tsx`
- `test/unit/guard-deny.test.ts`
- `test/unit/autopilot-run.test.ts`
- `test/unit/autopilot-journal.test.ts`
- `test/unit/flight-recorder-detail.test.tsx`
- `test/contract/profile-edit.test.ts`
- `test/contract/profile-move.test.ts`
- `test/contract/flight-recorder-service.test.ts`
- `test/e2e/flight-recorder.spec.ts`
- `test/fixtures/guard-log/refusals.jsonl`
- `docs/features/pr-inbox.md`
- `docs/features/projects.md`
- `docs/features/flight-recorder.md`
- `docs/features/ru/flight-recorder.md`

## Готово, когда

- [ ] В виде PR нет «Allow verification change»; `owner-mark.ts` и оба IPC-канала удалены (grep).
- [ ] В редакторе Profile-а нет поля «Verification paths»; Profile со старым полем открывается и сохраняется без
  ошибки (contract test).
- [ ] Старая запись journal-а с отказом `verification-path` показывается без ошибки (unit test).
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0.
- [ ] `ci-ok` зелёный на head PR, и push run `main` после merge зелёный.
