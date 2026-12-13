# 04 — «View» в PR Inbox открывает Review mode только для чтения; resolved thread не считается в дереве файлов

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S22-M1 и S22-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `cbfce7c84`:

- Кнопка «View» строки PR Inbox (`src/renderer/pr-inbox/PrInboxView.tsx:561`) открывает Review mode только для
  чтения: `openReviewMode(…, 'myself', true)` (`src/renderer/pr-review/review-store.ts:73`). Review mode решает, можно
  ли здесь править: `const local = readOnly === null && open?.readOnly !== true`
  (`src/renderer/pr-review/ReviewMode.tsx:82`). Только при `local` он читает черновик (`:100`) и создаёт его через
  `prReview.start` (`:154`, `:158`); без `local` в шапке chip «Read only» (`pr-review-read-only`, `:521`–`:522`).
- Счётчик в дереве файлов складывает открытые thread-ы GitHub и комментарии черновика:
  `threadsOf = … row.threads.filter((thread) => !thread.isResolved && thread.path === path).length` (`:375`), число
  стоит в `pr-review-tree-count` (`:381`–`:382`).

Два выживших mutant-а:

- S22-M1 — `local = readOnly === null` (`:82`): «View» на своей Machine (где `readOnly` — null) открывает Review mode для
  правки, зовёт `prReview.start` и создаёт черновик review, хотя человек просил только посмотреть. Test-ы файла
  открывают read-only Review mode только через `mountReview({ readOnly: '…' })` (`test/unit/review-mode.test.tsx:191`),
  где `readOnly` — строка; случай «`readOnly` null, `open.readOnly` true» не проверен.
- S22-M2 — `!thread.isResolved &&` удалено (`:375`): resolved thread-ы считаются открытыми, и у файла, где всё решено,
  стоит число. Фикстура (`:56`) даёт только thread с `isResolved: false`.

## Что делаем

Добавить два test-а в `test/unit/review-mode.test.tsx`, блок «Review mode» (`:248`). Проверка — через то, что человек
видит: chip «Read only», число у файла в дереве; вызовы main — через fake bridge файла (`preload`, `:116`).

1. S22-M1: `preload()`; импорт `ReviewMode` и `review-store` так же, как в `mountReview` (`:191`);
   `openReviewMode({ projectId: PROJECT, repo: REPO, number: NUMBER }, 'myself', true)`;
   `render(<ReviewMode projectId={PROJECT} row={row()} readOnly={null} onRefresh={vi.fn()} />)`; дождаться дерева
   (два `changes-tree-file`, как в `mountReview`) → `screen.getByTestId('pr-review-read-only').textContent` — «Read only»,
   `calls('prReview.start')` пуст. С mutant-ом chip-а нет, `prReview.start` вызван.
2. S22-M2: `preload()`; `mountReview({ row: row({ threads: [{ …thread фикстуры (:56), isResolved: true }] }) })` → у
   строки дерева `src/net/retry.ts` (`treeFile`, `:201`) нет `pr-review-tree-count`. С mutant-ом там `1`.

`mountReview` не меняется: test S22-M1 открывает Review mode сам.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/review-mode.test.tsx` убивают каждый свой mutant: «`readOnly === null && open?.readOnly !== true`
      → `readOnly === null`» (`src/renderer/pr-review/ReviewMode.tsx:82`) и «`!thread.isResolved &&` удалено» (`:375`).
      Исполнитель ставит каждый mutant отдельно в своём worktree, запускает test-ы
      (`node scripts/vitest-electron.mjs test/unit/review-mode.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/pr-review/ReviewMode.tsx`) и записывает exit code с mutant-ом и без как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-mode.test.tsx` exit 1 with S22-M1 (local = readOnly === null) and exit 1 with S22-M2 (!thread.isResolved removed), exit 0 without a mutant · mac - · 2bd2a62056d56df4c7b49eec189f8990194d211b
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-mode.test.tsx test/unit/review-comments.test.tsx` exit 0, 51 passed; existing tests untouched · mac - · 2bd2a62056d56df4c7b49eec189f8990194d211b
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/review-mode.test.tsx` — критерий 1 (extend: блок «Review mode», `:248`; `mountReview`, `:191`; test read-only, `:490`)

## Где в коде

- `src/renderer/pr-review/ReviewMode.tsx` — `local` (`:82`), чтение черновика (`:100`), `prReview.start` (`:154`, `:158`), `threadsOf` (`:375`), счётчик (`:381`–`:382`), chip «Read only» (`:521`).
- `src/renderer/pr-review/review-store.ts` — `openReviewMode` (`:73`).
- `src/renderer/pr-inbox/PrInboxView.tsx` — кнопка «View» (`:561`).
- `test/unit/review-mode.test.tsx` — `row` (`:34`), thread фикстуры (`:56`), `preload` (`:116`), `mountReview` (`:191`), `treeFile` (`:201`), блок «Review mode» (`:248`).

## Итог

- Два новых test-а в `test/unit/review-mode.test.tsx`, в конце блока «Review mode»: «View on this Machine …» (`:504`,
  store открыт read only, prop `readOnly` — `null`: chip «Read only», ни `prReview.start`, ни `prReview.draft`) и
  «a resolved thread is not counted in the tree …» (`:516`, thread фикстуры с `isResolved: true`: у
  `src/net/retry.ts` нет `pr-review-tree-count`). `mountReview` и прежние test-ы не менялись.
- Mutant S22-M1 (`local = readOnly === null`) — exit 1; S22-M2 (`!thread.isResolved &&` убрано) — exit 1; ещё один,
  условие chip-а `!local` → `readOnly !== null` — exit 1. Без mutant-а — exit 0 (51 test в двух файлах модуля).
- Код верен: новые test-ы зелёные на нём без правок.
- Code story: [04](../stories/04-view-в-pr-inbox-открывает-review-mode-только-для-чтения.md).
