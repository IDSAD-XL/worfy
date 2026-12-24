# 354 — Review pull request-а: текст, набранный во время Save, и Submit при открытом другом PR

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/354
Blocked by: 348
Source: review тикета 348 (дефекты review pull request-а), 2026-12-24; первые три дефекта подтверждены probe-ами и на main `2fa900806`

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Второй комментарий вместо правки.** Человек жмёт Save в Edit и продолжает печатать, пока Save идёт. Popover остаётся, но `editing` уже
   сброшен (`src/renderer/pr-review/review-comments.tsx`, `saveOpen`), и следующий Save создаёт новый комментарий. То же после Cancel во время
   Save и Edit другого комментария: старый остаётся, рядом появляется новый. На GitHub уходит лишний комментарий.
2. **Успешный Submit закрывает Review mode другого PR**, если человек открыл его, пока Submit шёл (`src/renderer/pr-review/ReviewMode.tsx`,
   `submitted`). Черновик цел, но место чтения потеряно.
3. **Изменение, которое не записалось** (диск полон), ждёт следующего изменения или выхода (`src/main/github/pr-review-draft.ts`, `change`). Если
   worfy упадёт раньше, показанный человеку комментарий пропадёт.
4. **Диалог Finish review, открытый снова до ответа 502**, остаётся без пометки «GitHub did not confirm the review»; его Submit main отклонит.

## Что делаем

- Конец Save трогает только тот Edit, который сохраняли. Если в нём дописали текст, он остаётся открытым на сохранённом комментарии, и следующий
  Save меняет его.
- Submit закрывает Review mode, только если открыт тот же PR; сообщение об успехе остаётся.
- Незаписанное изменение worfy пишет снова само, с паузой между попытками, пока не выйдет или пока файл не запишется.
- После неудачного Submit открытый диалог того же PR показывает состояние нового черновика; текст summary, который человек набрал, цел.

## Готово, когда

- [x] Test: текст, дописанный во время Save, и Edit другого комментария после Cancel второго комментария не создают; набранное цело.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx --repeats 9` exit 0 · mac - · 8313836928807492b271a09ecb69846559fc036d
- [x] Test: успешный Submit одного PR оставляет Review mode другого; своего закрывает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx --repeats 9` exit 0 · mac - · 8313836928807492b271a09ecb69846559fc036d
- [x] Test: после неудачной записи изменение попадает в файл без нового действия человека; timer не остаётся после выхода.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-draft.test.ts --repeats 9` exit 0 · mac - · 8313836928807492b271a09ecb69846559fc036d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-draft.test.ts test/contract/harness-pr-review-draft.test.ts --repeats 9` exit 0 · mac - · 4259717ebb9ded7088a08f0f5a82649ce47fd71e
- [x] Test: снова открытый диалог после 502 говорит о неподтверждённом review.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/finish-review-dialog.test.tsx --repeats 9` exit 0 · mac - · 8313836928807492b271a09ecb69846559fc036d
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: test-run pass · `pnpm lint` exit 0; 27 mutants red · mac - · 8313836928807492b271a09ecb69846559fc036d
  - evidence: test-run pass · `pnpm lint` exit 0; 41 mutants red · mac - · 4259717ebb9ded7088a08f0f5a82649ce47fd71e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3349 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/renderer/pr-review/review-comments.tsx`, `ReviewMode.tsx`, `FinishReviewDialog.tsx`
- `src/main/github/pr-review-draft.ts`

## Итог

- **Save.** Ответ на Save заканчивает только тот popover, в котором его нажали. Дописанный текст остаётся в нём, и следующий Save меняет
  сохранённый комментарий; так же и для нового комментария. Edit другого комментария, открытый тем временем, не тронут.
- **Submit.** Закрывает Review mode, только если открыт тот же PR. Toast показывается всегда.
- **Незаписанное изменение.** worfy пишет его снова каждые 5 секунд, пока файл не запишется или пока worfy не выйдет. Сообщение теперь
  «worfy tries again every 5 s, and when it quits», стоит до удачной записи и потом уходит само. Интервал записей прежний.
- **Диалог Finish review.** Открытый во время Submit, после 502 он говорит «GitHub did not confirm the review» и показывает ушедшие тексты.
  Набранный с тех пор summary виден под ними; если GitHub потом отказал, он возвращается в поле.

Вне «Где в коде» изменены `pr-review-submit.ts` (`read`: сообщение рядом с черновиком больше не отказ), `review-store.ts` и
`src/shared/ipc/pr-review.ts` (`DRAFT_RETRY_MS`).

Проверено в jsdom и в contract test-ах, не в настоящем окне. Обновлён `docs/features/pr-inbox.md`. gate fast не запускался: полный run делает CI.

После первого review исправлено:

- **Lock.** Lock, который worfy создал на полном диске и не смог заполнить, сразу убирается: чтение черновика, следующая попытка и выход его не
  ждут. EPERM и EACCES значат «занят», только когда `.lock` есть; иначе человек видит настоящую причину. То же в `harness/bin/pr-review-draft`.
- **Причина.** В ней больше нет имени временного файла, поэтому в log она попадает один раз.
- **Agent review.** Отметка `writing`, которая не записалась, снимается: review не началось, и позже она не появится.
- **Popover** переходит на заново нарисованный блок своего комментария.
- **Summary**, набранный, пока Submit шёл, после успеха не пропадает молча: toast говорит, что он не ушёл, и даёт **Copy it**.
