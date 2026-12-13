# 02 — Поиск PR после смены аккаунта GitHub не отвечает из памяти прошлого аккаунта

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S16-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `171ecb27b` поиск PR (`PrSearch.run`, `src/main/github/pr-search.ts:270`) помнит ответ GitHub 60 секунд
(`PR_SEARCH_MEMORY_MS`, `:46`). Ключ памяти — `memoryKey` (`:294`): id Project-а, аккаунт GitHub Project-а
(`account`, `:292`), строки запроса и страницы. Тот же ключ в пределах 60 s отвечает из памяти с `fromMemory: true`
(`:296`–`:297`), без вызова GitHub.

Выживший mutant S16-M2: `accountKey` убран из `memoryKey`. 60 s после смены GitHub-аккаунта Project-а тот же поиск
отвечает строками и viewer-ом прошлого аккаунта из памяти: человек видит PR, которые видит другой аккаунт, и не видит
своих. Test «the same search within 60 s answers from memory» (`test/contract/pr-search.test.ts:217`) идёт под одним
аккаунтом; test двух аккаунтов (`:441`) проверяет `pull`, не `run`.

## Что делаем

Добавить test в `test/contract/pr-search.test.ts`, блок «prSearch.run: the rows» (`:180`), рядом с `:217`.

1. `setUp([stubPull(WEB, 5)])` (`:108`), `bench.answers([{ q: PROJECT_Q, nodes: [node(WEB, 5)] }])`; token второго
   аккаунта — в `tokens.json`, как в `:443`.
2. Свой `PrSearch` (как в `:446`), чей `account()` отвечает `ME`, а после первого поиска — другим login-ом.
3. Поиск `'retry'` дважды, часы сдвинуты меньше чем на 60 s между ними.
4. Второй ответ — `fromMemory: false`; `bench.searchCalls()` — два; `gh auth token` спрошен для обоих login-ов (как
   проверка `:452`).

С mutant-ом второй ответ — из памяти (`fromMemory: true`), вызов search один. Viewer в ответе stub-а фиксирован
(`graphql.json`, `:110`), поэтому test проверяет не viewer, а то, что поиск ушёл в GitHub под новым аккаунтом.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/pr-search.test.ts`: с mutant-ом «`accountKey` убран из `memoryKey`»
      (`src/main/github/pr-search.ts:294`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/pr-search.test.ts`), снимает mutant
      (`git checkout -- src/main/github/pr-search.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-search.test.ts` exit 1 with mutant accountKey dropped from memoryKey (pr-search.ts:294), exit 0 without it · mac - · c4ac0b300ad1dfd5e06e7e030a7473c30bbc8938
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-search.test.ts` exit 0 (35 passed), existing tests unchanged · mac - · c4ac0b300ad1dfd5e06e7e030a7473c30bbc8938
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/pr-search.test.ts` — критерий 1 (extend: блок «prSearch.run: the rows», `:180`; образцы `:217` и `:441`)

## Где в коде

- `src/main/github/pr-search.ts` — `PR_SEARCH_MEMORY_MS` (`:46`), `run` (`:270`), аккаунт (`:292`), `memoryKey` (`:294`), ответ из памяти (`:296`–`:297`).
- `test/contract/pr-search.test.ts` — `setUp` (`:108`), `run` (`:138`), test памяти (`:217`), test двух аккаунтов (`:441`, `tokens.json` на `:443`).

## Итог

- Код не менялся: test подтвердил, что `PrSearch.run` и сейчас верен — после смены аккаунта тот же поиск в пределах
  60 s уходит в GitHub под новым аккаунтом.
- Новый test `test/contract/pr-search.test.ts:230` (блок «prSearch.run: the rows»): свой `PrSearch`, чей `account()`
  отвечает `dev-me`, а после первого поиска — `dev-other` (token второго login-а — в `tokens.json`). Второй поиск
  `'retry'` через 30 s: `fromMemory: false`, вызовов search два, `gh auth token` спрошен для `dev-me` и `dev-other`,
  ни одной записи в GitHub.
- Mutant S16-M2 «`accountKey` убран из `memoryKey`» (`src/main/github/pr-search.ts:294`) — test красный, exit 1.
  Mutant «`accountKey` всегда `''`» (`:293`) — красный, exit 1. Без mutant-ов — exit 0, 35 test-ов файла.
