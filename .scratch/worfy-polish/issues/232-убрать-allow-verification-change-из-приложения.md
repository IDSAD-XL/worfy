# 232 — Убрать «Allow verification change» и поле Verification paths из приложения

Type: task
Status: done 2026-12-07T12:13Z
PR: #2772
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-inbox-view.test.tsx` exit 0 · mac - · fedb4170949fb9ea86f3784e2f8bcf0413ce46d0
- [ ] В редакторе Profile-а нет поля «Verification paths»; Profile со старым полем открывается и сохраняется без
  ошибки (contract test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-edit.test.ts test/contract/profile-move.test.ts` exit 0 · mac - · fedb4170949fb9ea86f3784e2f8bcf0413ce46d0
- [ ] Старая запись journal-а с отказом `verification-path` показывается без ошибки (unit test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guard-deny.test.ts test/unit/flight-recorder-detail.test.tsx` exit 0 · mac - · fedb4170949fb9ea86f3784e2f8bcf0413ce46d0
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on pr-inbox-view, guard-deny, flight-recorder-detail, profile-edit, profile-move exit 0 (166 tests); `pnpm typecheck` exit 0; `pnpm lint` exit 0 on the merged head (review 2772-r1) · mac - · b3ff9824536e0055f64d5e76564f586c85494f29
- [ ] `ci-ok` зелёный на head PR, и push run `main` после merge зелёный.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47812043427/job/146614435201 · ci - · b3ff9824536e0055f64d5e76564f586c85494f29

## Итог

- Кнопки «Allow verification change» в виде PR больше нет. Удалены `src/main/github/owner-mark.ts`,
  `src/renderer/pr-inbox/VerificationChange.tsx`, каналы `prInbox.verification` и `prInbox.allowVerification` со схемами
  (`src/shared/ipc/pr-inbox.ts`) и их обработчики (`src/main/ipc/pr-inbox.ts`). Вид PR шлёт из каналов `prInbox.*`
  только `prInbox.get`, `prInbox.markSeen` и `prInbox.drafts` (`test/unit/pr-inbox-view.test.tsx`).
- В «Edit profile» нет раздела «Verification paths». Main больше не запускает `bin/profile --field verification.paths`:
  `readVerificationPaths` удалён из `src/main/workflow/profile.ts`, поля `verificationPaths` и `verificationPathsMiss`
  ушли из ответа `profileEdit.read`. Компонент `ReadOnlyList` (`ProfileFields.tsx`) и подписи `VERIFICATION_MISSING`
  (`profile-fields.ts`) удалены: других пользователей у них не было. Profile, где `verification.paths` ещё записано,
  открывается и сохраняется через настоящий `bin/profile-set`, остальные поля не теряются
  (`test/contract/profile-edit.test.ts`).
- У правил `verification-path`, `verification-path-no-ticket`, `verification-path-detached` и `ticket-trail-edit` больше
  нет подписей в блоке «Guard» Run history (`src/shared/autopilot/guard-deny.ts`). Старая строка journal-а с таким
  правилом показывается его id, как любое правило, которого эта сборка не знает; разбор строки не менялся.
- Test-ы удалённого кода удалены: `test/unit/owner-mark.test.ts`, `test/unit/pr-inbox-verification.test.tsx`,
  `test/unit/profile-fields-verification.test.tsx`.
- Страницы `docs/features/pr-inbox.md`, `projects.md`, `flight-recorder.md` и `ru/flight-recorder.md` больше не
  описывают кнопку и поле.
- Не сделано здесь: `docs/features/gate-and-github.md` (строки 405, 417–418) ещё ссылается на удалённые файлы, и
  `pnpm lint` (шаг `check-feature-docs`) красный, пока ticket 231 не уберёт эти строки. Страница в след ticket-а 231,
  поэтому PR вливается после 231.
