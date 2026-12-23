# 348 — Review pull request-а: неподтверждённый Submit виден, Edit не теряет текст, Suggest change не обрезает строки

Type: task
Status: claimed 2026-12-23T22:42Z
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

- [ ] Test: Submit без подтверждения и закрытый диалог: полоса и Discard говорят о возможном review на GitHub; снова открытый диалог держит вид review.
- [ ] Test: удаление комментариев до и после того, что открыт в Edit, текста не теряет; при одинаковых текстах Save меняет свой комментарий.
- [ ] Test: `suggestion` вокруг строк с fence разбирается целиком; без fence блок прежний.
- [ ] Test: незаписанная отметка `submitting` оставляет черновик и все его комментарии как были.
- [ ] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/pr-review/FinishReviewDialog.tsx`, `ReviewMode.tsx`, `review-comments.tsx`
- `src/main/github/pr-review-draft.ts`, `src/main/github/pr-review-submit.ts`
