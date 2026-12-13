# 10 — Story ветки читает код из worktree именно этой ветки

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/10
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` вопрос к Code story читает код PR из worktree, где checkout-нута ветка PR: `checkout` в
зависимостях stories (`src/main/ipc/stories.ts:234`) зовёт `worktreeOf` (`:174`). Та разбирает
`git worktree list --porcelain` по блокам и берёт блок, одна из строк которого ровно `branch refs/heads/<ветка>`:
`:178` — `block.split('\n').includes(`branch refs/heads/${branch}`)`.

Выживший mutant: точное совпадение строки → `block.includes(…)` (поиск подстроки). Test-ы остаются зелёными: в
test-ах `test/contract/stories-handler.test.ts` нет двух веток, где имя одной — начало имени другой. С таким кодом
story ветки `feat` читает код из worktree ветки `feat-2`, если тот стоит в списке раньше: ответ на вопрос о коде PR
опирается на чужой код.

## Что делаем

Добавить test в `test/contract/stories-handler.test.ts`, рядом с `PR #7 of two repositories` (`:447`): в репозитории
Project-а два worktree (`git worktree add`), сначала ветки `feat-2`, потом ветки `feat`; PR, который отдаёт stub gh,
называет `headRefName: 'feat'` → вопрос `stories.ask` читает папку worktree-а `feat` (`mocks.requests[0].opts.readFolders`).

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/stories-handler.test.ts`: с mutant-ом «`block.split('\n').includes(…)` →
      `block.includes(…)`» (`src/main/ipc/stories.ts:178`) он красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/stories-handler.test.ts`),
      снимает mutant (`git checkout -- src/main/ipc/stories.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/stories-handler.test.ts` exit 1 with the mutant block.includes(…) in worktreeOf (src/main/ipc/stories.ts:178), exit 0 without it · mac - · 39e6d6e1817ba3b03e9243cfe4e78ed4cb00d8ac
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/stories-handler.test.ts` exit 0, 18 of 18; the diff only adds a test · mac - · 39e6d6e1817ba3b03e9243cfe4e78ed4cb00d8ac
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0 and `pnpm typecheck` exit 0 · mac - · 39e6d6e1817ba3b03e9243cfe4e78ed4cb00d8ac

## Тесты

- `test/contract/stories-handler.test.ts` — критерии 1 и 2 (extend: рядом с `PR #7 of two repositories`, `:447`)

## Где в коде

- `src/main/ipc/stories.ts` — `worktreeOf` (`:174`), совпадение строки ветки (`:178`), `checkout` (`:234`).
- `test/contract/stories-handler.test.ts` — worktree в `beforeEach` (`:117`), `PR #7 of two repositories` (`:447`).

## Итог

- Только test: код и так был верен.
- Поправка к посылке тикета: `worktreeOf` зовёт не вопрос `stories.ask`, а сборка story кнопкой (`stories.make`):
  `checkout` из `appMaker` (`src/main/ipc/stories.ts:234`) получает ветку из `headRefName` ответа `gh pr view`.
  `stories.ask` выбирает checkout иначе — по HEAD worktree-а (`askFolder`), `headRefName` не читает. Поэтому test
  идёт через `stories.make`, и стоит он в блоке `stories.stop and a story made by the button (stories.make)`, а не
  рядом с `PR #7 of two repositories`.
- `test/contract/stories-handler.test.ts:343` — в репозитории Project-а worktree ветки `feat-2`, потом ветки `feat`
  (test сначала проверяет, что `feat-2` стоит в `git worktree list --porcelain` раньше); stub gh отдаёт PR с
  `headRefName: 'feat'` → запрос сборки читает папку worktree-а `feat` (`readFolders`).
- Mutant «`block.split('\n').includes(…)` → `block.includes(…)`» (`src/main/ipc/stories.ts:178`) — exit 1, без
  него — exit 0. Второй mutant, `checkout` всегда отдаёт папку репозитория (worktree не ищется) — тоже exit 1.
- Существующие test-ы не менялись; файл — 18 из 18 зелёные.
