# 348 — Review pull request-а: неподтверждённый Submit виден, Edit не теряет текст, Suggest change не обрезает строки

Type: task
Status: done 2026-12-23T23:45Z
PR: #3350
Branch: worfy-polish/348
Blocked by: None — can start immediately
Source: чтение `src/renderer/pr-review/` и `src/main/github/pr-review-*.ts` на main `2fa900806`, 2026-12-24; каждый дефект с красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Submit без подтверждения не виден, и worfy говорит неправду.** GitHub ответил 502 на Submit, человек закрыл диалог. Полоса внизу прежняя,
   без «GitHub did not confirm the review», а Discard уверяет «Nothing was on GitHub, so nothing changes there», хотя review может там быть.
   Человек пишет его заново, и на GitHub их два. `src/renderer/pr-review/FinishReviewDialog.tsx:160` берёт из ответа только `head` и `reason`,
   `ReviewMode.tsx:496` черновик не перечитывает. Диалог, открытый снова, предлагает Comment вместо выбранного Approve.
2. **Удаление другого комментария ломает открытый Edit.** Во втором комментарии открыт Edit и набран текст; человек удаляет первый, потом
   третий: popover закрывается, текст пропал. При одинаковом тексте на двух строках Save после удаления переписывает чужой комментарий.
   `src/renderer/pr-review/review-comments.tsx:382` и `:417` держат старый `index`; `locate` (`src/main/github/pr-review-draft.ts:92`) ищет по
   файлу, тексту и ближайшему месту, строку не сверяет.
3. **Suggest change обрезает строки с code fence.** Блок `suggestion` всегда из трёх backtick-ов (`review-comments.tsx:432`): строки
   Markdown-файла с блоком ` ```sh ` кончают его раньше, и принятая правка удалит остаток.
4. **Отметка `submitting` не записалась на диск** (диск полон): ответ «Not submitted», но изменение осталось в очереди
   (`src/main/github/pr-review-draft.ts:654`, `src/main/github/pr-review-submit.ts:206`), черновик становится `submitting`, а комментарий,
   убранный в диалоге, теряется.

## Что делаем

- Любой ответ Submit отдаёт свой черновик в Review mode: полоса, Discard и снова открытый диалог показывают состояние после этого ответа.
- `ReviewCommentRef` называет ещё строку и сторону, `locate` их сверяет; комментарий, которого по ним нет, даёт прежний отказ. Удаление и
  перенос одного комментария не трогают открытые Edit и Move другого. Skill и script Agent review, если они пользуются тем же ref, работают.
- Fence блока `suggestion` длиннее самого длинного ряда backtick-ов в выбранных строках, но не короче трёх.
- Отметка `submitting`, которую не удалось записать, снимается из очереди: черновик остаётся таким, каким был до Submit.

## Готово, когда

- [x] Test: Submit без подтверждения и закрытый диалог: полоса и Discard говорят о возможном review на GitHub; снова открытый диалог держит вид review.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/finish-review-dialog.test.tsx` exit 0 · mac - · ef885c629391ef35ce018f8553d60e812a8a0e7e
- [x] Test: удаление комментариев до и после того, что открыт в Edit, текста не теряет; при одинаковых текстах Save меняет свой комментарий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/pr-review-draft-format.test.ts` exit 0 · mac - · ef885c629391ef35ce018f8553d60e812a8a0e7e
- [x] Test: `suggestion` вокруг строк с fence разбирается целиком; без fence блок прежний.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx` exit 0 · mac - · ef885c629391ef35ce018f8553d60e812a8a0e7e
- [x] Test: незаписанная отметка `submitting` оставляет черновик и все его комментарии как были.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-submit.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · ef885c629391ef35ce018f8553d60e812a8a0e7e
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · ef885c629391ef35ce018f8553d60e812a8a0e7e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3345 · - - · cfc0cc9231df639bf965bde3206b1a3d740a242f

## Где в коде

- `src/renderer/pr-review/FinishReviewDialog.tsx`, `ReviewMode.tsx`, `review-comments.tsx`
- `src/main/github/pr-review-draft.ts`, `src/main/github/pr-review-submit.ts`

## Итог

Четыре дефекта review чужого PR исправлены.

- **Submit без подтверждения.** После любого неудачного Submit Review mode читает черновик заново, и если его закрыли и
  открыли, пока Submit шёл. Полоса и Discard говорят, что review может быть на
  GitHub, а снова открытый диалог держит вид review и текст.
- **Edit и Move.** Ref комментария называет файл, строки (и начало диапазона), сторону и текст. Удаление и перенос одного не трогают Edit и
  Move другого, Save при одинаковых текстах меняет свой. Комментария по ref нет — прежний отказ, и черновик читается заново.
- **Suggest change.** Fence длиннее любого ряда backtick-ов в строках; без них блок прежний.
- **Отметка `submitting`.** Не записалась — снимается из очереди, черновик и его комментарии остаются как были. POST не уходит.

Кто ещё строит ref: никто. Script `pr-review-draft` только добавляет комментарии, skill Agent review вызывает его. Формат файла черновика не
изменился, старые файлы открываются.

Изменилось поведение: комментарий, который тем временем перенесли из другого окна, теперь не удаляется и не правится по одному тексту, worfy
отказывает и показывает новое место.

Проверено в jsdom и в contract test-ах, не в настоящем окне. Обновлён `docs/features/pr-inbox.md`. gate fast не запускался: полный run делает CI.
