# 11 — Drafts и Send отказывают repo из трёх частей

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/11
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` каналы drafts и Send ответов PR (`prInbox.drafts`, `prInbox.saveDraft`, `prInbox.discard`,
`prInbox.send`) принимают repository как `owner/name`: `repoSchema` (`src/shared/ipc/pr-inbox.ts:249`) —
`/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/u`; через `pullInput` (`:285`) он входит в схему
каждого из них (`:315`–`:328`).

Выживший mutant: regex теряет `^`. Test-ы остаются зелёными: test-ы `test/contract/pr-inbox-send.test.ts` дают только
правильный repo. С таким кодом вход `x/owner/name` проходит проверку (совпадает его хвост `owner/name`): Send и drafts
работают с путём, которого у GitHub нет, а имя файла drafts и адрес ответа собираются из строки с лишней частью.

## Что делаем

Добавить test в `test/contract/pr-inbox-send.test.ts`, в блок `which reply, and where it goes` (`:530`):
`prInbox.drafts` и `prInbox.send` с `repo: 'a/b/c'` → отказ проверки входа, handler не вызван, на GitHub ничего не
отправлено (`writes(s.gh)` пуст); `prInbox.drafts` с правильным `owner/name` проходит, как раньше.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/pr-inbox-send.test.ts`: с mutant-ом «убрать `^` из `repoSchema`»
      (`src/shared/ipc/pr-inbox.ts:249`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts`), снимает mutant
      (`git checkout -- src/shared/ipc/pr-inbox.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts` exit 1 with the ^ of repoSchema removed (also exit 1 with $ removed and with / in the owner class), exit 0 without a mutant · mac - · 78bdc1e4cfaa7aceab06339e4931e6d2041fcc9e
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts` exit 0, 35 of 35, the diff only adds a test · mac - · 78bdc1e4cfaa7aceab06339e4931e6d2041fcc9e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/pr-inbox-send.test.ts` — критерии 1 и 2 (extend: блок `which reply, and where it goes`, `:530`)

## Где в коде

- `src/shared/ipc/pr-inbox.ts` — `repoSchema` (`:249`), `pullInput` (`:285`), каналы drafts и Send (`:315`–`:328`).
- `test/contract/pr-inbox-send.test.ts` — `call` (`:148`), `pull` (`:166`), блок `which reply, and where it goes` (`:530`).

## Итог

- Только test: код и так был верен, без mutant-а новый test зелёный.
- `test/contract/pr-inbox-send.test.ts:594` — `prInbox.drafts`, `prInbox.saveDraft`, `prInbox.discard` и `prInbox.send` с
  `repo: 'a/b/c'` получают отказ `<канал>: invalid input` от проверки входа; методы `PrReplySender` (`drafts`, `save`,
  `discard`, `send`) не вызваны, записей в GitHub нет (`writes(s.gh)` и `posted(s.gh)` пусты). `prInbox.drafts` с
  `owner/name` читает drafts, как раньше.
- Mutant-ы в `repoSchema` (`src/shared/ipc/pr-inbox.ts:249`), каждый отдельно, команда
  `node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts`: без `^` — exit 1; без `$` — exit 1; `/` в
  классе символов owner — exit 1. Без mutant-а — exit 0, 35 из 35.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. `ci-ok` на head PR — ждёт Orchestrator.
