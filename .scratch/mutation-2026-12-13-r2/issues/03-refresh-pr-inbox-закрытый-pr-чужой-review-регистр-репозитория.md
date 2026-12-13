# 03 — `refresh` PR inbox: закрытый PR уходит, «Review requested» только для текущего пользователя, репозиторий без учёта регистра

Type: task
Status: done 2026-12-13T06:18Z
PR: #2930
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M2, M3 и M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `9bd6ece6f` PR inbox (список PR-ов, которые ждут человека) умеет перечитать один PR вне очереди поиска —
`refresh(repo, number)` (`src/main/github/inbox.ts:583`; его зовут уведомления GitHub, `src/main/github/inbox-notifications.ts:264`, и чтение
одного PR для pr-follow, `src/main/ipc/actions.ts:56`):

- `:590` — Project берёт PR, если его репозиторий совпадает с одним из репозиториев Profile без учёта регистра.
- `:606` — PR, которого нет или который уже не `OPEN` (влит, закрыт), уходит из inbox (`state.members.delete`).
- `:607` — новый PR входит в inbox; `reviewRequested` — только если review запрошен у текущего пользователя
  (`cache.viewer`).

Три выживших mutant-а, test-ы остаются зелёными. Test `refresh` (`test/contract/pr-inbox.test.ts:310`) проверяет только
открытый PR, review у текущего пользователя и то же написание репозитория.

- M2 — убрано `pull.state !== 'OPEN'` (`:606`): влитый или закрытый PR остаётся в inbox до следующего поиска (до 5
  минут, `INBOX_SEARCH_INTERVAL_MS`, `:59`), хотя уведомление о слиянии уже пришло.
- M3 — `reviewRequested` по любому запросу review (`:607`): после `refresh()` PR, где review ждут от коллеги, попадает
  в «Review requested» человека.
- M4 — сравнение репозитория с учётом регистра (`:590`): `refresh('Owner/Repo', n)` при `owner/repo` в Profile ничего
  не делает, и PR из уведомления не обновляется. Ключ PR (`keyOf`, `:139`) регистр уже опускает.

## Что делаем

Добавить три test-а в `test/contract/pr-inbox.test.ts`, рядом с test-ом `refresh` (`:310`):

1. PR в inbox после `tick()`, потом stand-in GitHub отдаёт его с `state: 'MERGED'` (`stubPull` переносит `extra.pull`,
   `:71`); после `refresh(API, n)` этого PR нет ни в одной группе `snapshot`.
2. Новый PR, review запрошен у другого login-а (не `ME`); после `refresh(API, n)` PR в inbox, но не в группе
   `needs-review`.
3. Новый PR в `API`; `refresh` с тем же именем в другом регистре (`API.toUpperCase()`): PR прочитан и стоит в inbox.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/pr-inbox.test.ts` убивают каждый свой mutant: «убрать `pull.state !== 'OPEN'`»
      (`src/main/github/inbox.ts:606`), «`reviewRequested` по любому запросу» (`:607`), «сравнение репозитория с учётом
      регистра» (`:590`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает файл
      (`node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts`), снимает mutant (`git checkout`) и записывает
      exit code каждого из трёх прогонов с mutant-ом и прогона без mutant-а как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` exit 1 with each mutant (M2 inbox.ts:606 state check removed, M3 :607 reviewRequested on any request, M4 :590 case-sensitive repo), exit 0 without · mac - · 0c3baa1ddb1f56bedc774ec0d9e9303cee8537ea
  - evidence: review pass · PR #2930 · - - · 6087c368f590ce68ac2867a34481cd7544cf3e48
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` exit 0, 66 of 66; the diff only adds three tests · mac - · 0c3baa1ddb1f56bedc774ec0d9e9303cee8537ea
  - evidence: review pass · PR #2930 · - - · 6087c368f590ce68ac2867a34481cd7544cf3e48
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058278768/job/150911053143 · ci - · 6087c368f590ce68ac2867a34481cd7544cf3e48

## Тесты

- `test/contract/pr-inbox.test.ts` — критерии 1 и 2 (extend: рядом с test-ом `refresh`, `:310`)

## Где в коде

- `src/main/github/inbox.ts` — `keyOf` (`:139`), `refresh` (`:583`), сравнение репозитория (`:590`), уход PR (`:606`), `reviewRequested` (`:607`).
- `test/contract/pr-inbox.test.ts` — `stubPull` (`:71`), test `refresh` (`:310`).

## Итог

- Три новых test-а в `test/contract/pr-inbox.test.ts` (`:327`, `:343`, `:358`), сразу после test-а `refresh`;
  существующие test-ы и код не менялись. Код и сейчас верен: без mutant-ов файл зелёный, 66 из 66, exit 0.
- `:327` — PR, влитый после поиска (`state: 'MERGED'`), уходит из inbox после `refresh`. Строк групп мало: такой PR
  и с mutant-ом M2 не попал бы ни в одну группу, его отсекает `groupOf` (`src/main/github/inbox-groups.ts:113`).
  Поэтому test проверяет ещё `snapshot.search.found` — список ключей `state.members` (`src/main/github/inbox.ts:641`).
  Mutant M2 (убрано `pull.state !== 'OPEN'`, `:606`) — exit 1.
- `:343` — новый PR Ana, review ждут от другого login-а: PR в `search.found`, но не в группе `needs-review`.
  Mutant M3 (`reviewRequested` по любому запросу, `:607`) — exit 1.
- `:358` — Project читает `demo-org/api`, а GitHub и уведомление пишут репозиторий заглавными: `refresh` в другом
  регистре читает PR, он в `search.found` и в `needs-review`. Отступление от буквы тикета: PR в stand-in GitHub
  заведён под заглавным написанием, а не под `API`. Stand-in (`test/fixtures/gh/gh-stub.mjs:334`) сравнивает имя
  репозитория с учётом регистра, настоящий GitHub — без; с PR под `API` запрос `DEMO-ORG/API#4` вернул бы «нет
  такого PR» и без mutant-а. Так test не трогает stand-in, который вне следа тикета. Mutant M4 (сравнение с учётом
  регистра, `:590`) — exit 1.
