# 06 — комментарий к цитате с одной картинкой не теряется по Esc; вставка текста и карточка отправленного

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S27-M7, S27-M8 и S27-M9

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` popover комментария к цитате в Session (`src/renderer/session/QuoteCommentParts.tsx`) закрывается
по Esc или клику снаружи, только если ничего не изменено. «Изменено» — другой текст или другое число картинок:
`const changed = popover.text.trim() !== popover.was.text.trim() || popover.images.length !== popover.was.images` (`:283`);
изменённый popover по Esc остаётся и просит «Save (…) or Cancel first.» (`:298`–`:300`). Вставка в поле берёт картинки из
буфера и не трогает простой текст: `if (images.length === 0) return` (`onPaste`, `:320`, проверка `:322`). Карточка
комментария при наведении (`HoverCard`, `:451`) показывает текст черновика или отправленного комментария:
`comment?.text ?? sent?.text ?? ''` (`:466`), без текста — «Image only» (`:484`).

Выжившие mutant-ы:

- S27-M7: `changed` без сравнения числа картинок. Новый комментарий только с картинкой закрывается по Esc — картинка
  потеряна.
- S27-M8: `images.length === 0` → `< 0`. Вставка простого текста в поле проглатывается (default отменён, текста нет).
- S27-M9: `?? sent?.text` удалено. Карточка отправленного комментария говорит «Image only» вместо его текста.

## Что делаем

Добавить test-ы в `test/unit/quote-comments-ui.test.tsx`, блок «the popover» (`:220`). Helper-ы файла: `Harness`
(`:58`), `select` (`:79`).

1. S27-M7. Как test «Esc in a changed popover keeps it…» (`:238`), но вместо текста — PNG через `quote-popover-file`
   (как `:292`); дождаться одной `quote-popover-image`; `keyDown` Escape в `quote-popover-text` → `quote-popover-error`
   совпадает с `/^Save \(.+\) or Cancel first\.$/`, `quote-popover-image` одна. С mutant-ом popover закрыт.
2. S27-M8. Открыть popover, `expect(fireEvent.paste(field, { clipboardData: { files: [] } })).toBe(true)` — default не
   отменён. С mutant-ом `false`.
3. S27-M9. По образцу test-а карточки (`:463`): `HoverCard` с `comment={null}` и `sent` с текстом «Check the lint step»
   → в dialog «Comment» (`quote-card`) этот текст, «Image only» нет. С mutant-ом «Image only».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/quote-comments-ui.test.tsx`: каждый красный со своим mutant-ом и зелёный без него —
      S27-M7 «`changed` без `|| popover.images.length !== popover.was.images`»
      (`src/renderer/session/QuoteCommentParts.tsx:283`), S27-M8 «`images.length === 0` → `images.length < 0`» (`:322`),
      S27-M9 «удалено `?? sent?.text`» (`:466`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает
      test-ы (`node scripts/vitest-electron.mjs test/unit/quote-comments-ui.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/session/QuoteCommentParts.tsx`) и записывает exit code с mutant-ом и без как evidence.
  - evidence: test-run pass · S27-M7, S27-M8, S27-M9 each applied alone: `node scripts/vitest-electron.mjs test/unit/quote-comments-ui.test.tsx` exit 1 (one new test red each); without mutants exit 0 · mac - · 579859a45f47384a36281dde1ba59da1d87fbdd6
- [ ] Test-ы проходят через то, что видит и делает человек (роли, текст, события ввода); ни один существующий test не
      изменён; остальные test-ы файла и `test/unit/composer-popovers.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quote-comments-ui.test.tsx test/unit/composer-popovers.test.tsx` exit 0 (58 tests) · mac - · 579859a45f47384a36281dde1ba59da1d87fbdd6
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 579859a45f47384a36281dde1ba59da1d87fbdd6

## Итог

Код не менялся: три новых test-а зелёные на нём как есть. В `test/unit/quote-comments-ui.test.tsx` добавлены:
«Esc in a popover changed by an image alone…» и «a paste of plain text into the field is left to the field…» в блоке
«the popover» (`:273`, `:286`); «the card of a sent comment shows the text it went with…» (`:511`) — в блоке «the popover
and the card on the kit», рядом со своим образцом (`:487`), потому что берёт оттуда helper `settle`. Каждый mutant
поставлен отдельно: S27-M7 — exit 1, красный только test картинки и Esc; S27-M8 — exit 1, красный только test вставки
текста; S27-M9 — exit 1, красный только test карточки. Без mutant-ов — exit 0 (51 test); вместе с
`test/unit/composer-popovers.test.tsx` — exit 0 (58). Существующие test-ы не тронуты. `pnpm lint`, `pnpm typecheck` —
exit 0. `ci-ok` на head PR этот исполнитель не ждал.

## Тесты

- `test/unit/quote-comments-ui.test.tsx` — критерии 1 и 2 (extend: блок «the popover», `:220`; образцы `:238`, `:292`, `:463`)
- `test/unit/composer-popovers.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/session/QuoteCommentParts.tsx` — `changed` (`:283`), Esc (`:298`–`:300`), `onPaste` (`:320`, `:322`), `HoverCard` (`:451`, текст `:466`, «Image only» `:484`).
- `test/unit/quote-comments-ui.test.tsx` — `Harness` (`:58`), `select` (`:79`), блок `:220`, test Esc (`:238`), картинка через picker (`:292`), карточка (`:463`).
