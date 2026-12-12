# 235 — PR inbox и PR search: подробности PR читаются, когда GitHub падает на required reviewers ruleset-а

Type: bug
Status: done 2026-12-09T16:44Z
PR: #2864
Branch: worfy-polish/235
Blocked by: None — can start immediately
Source: владелец 2026-12-09, скриншот вида Pull requests другого Project-а: «The last read failed: gh: Something went
wrong while executing your query on 2026-12-09T15:50:28Z. Please include `…` when reporting this issue.»

Кто: агент. Глубина review — `medium`.

## Что происходит

- Orchestrator воспроизвёл 2026-12-09 на трёх репозиториях того Project-а (имена не пишем: чужой проект). Поиск
  (`SEARCH_QUERY`, `src/main/github/inbox.ts:79`) отвечает exit 0. Падает второй запрос — подробности PR
  (`detailsArgs` + `PULL_FIELDS`, `src/main/github/inbox.ts:90-127`): exit 1 за 1–2 секунды (не timeout), тело
  `{"errors":[{"message":"Something went wrong while executing your query on <time>. Please include `<id>` when
  reporting this issue."}]}`.
- Падают все PR двух репозиториев из трёх, по одному и страницей. Перебором полей: падает только
  `baseRef { rules { nodes { parameters { ... on PullRequestParameters { requiredReviewers { … } } } } } }` — даже
  `requiredReviewers { __typename }`. Всё остальное в `PULL_FIELDS` отвечает. В третьем репозитории
  `requiredReviewers` — `[]`, и запрос проходит. Значит, GitHub не может отдать required reviewers ruleset-а этих
  репозиториев (ошибка на стороне GitHub); остальные правила ветки читаются.
- Итог: чтение inbox Project-а падает целиком, вид пишет «The last read failed», backoff растёт до 30 минут. Тот же
  `detailsArgs` читает PR вне inbox в PR search (`src/main/github/pr-search.ts:34`, `:56`) — там то же самое.
- `requiredReviewers` нужен только для `moreRules` правила PULL_REQUEST (`src/main/github/inbox.ts:159`, `:172`):
  «есть ещё правила — решает GitHub» (`src/shared/github/approvals.ts:90-136`,
  `src/renderer/pr-inbox/usePrInbox.ts:347`).

## Что строить

1. **Запрос без required reviewers, когда GitHub падает на них.** Страница подробностей упала с внутренней ошибкой
   GitHub (текст `Something went wrong while executing your query`) — та же страница читается снова тем же запросом
   без `requiredReviewers`. Если и он падает — ошибка как сейчас.
2. **Неизвестные required reviewers — «решает GitHub».** У PR, прочитанного без `requiredReviewers`, правило
   PULL_REQUEST получает `moreRules: true`: worfy не считает одобрения сам, решение берётся из `reviewDecision`
   GitHub-а (как для `requireExtraApprovalForUnattributedChanges`). Числа одобрений и остальные правила — как сейчас.
3. **Не тратить лишний вызов каждые 5 минут.** Репозиторий, где запрос с `requiredReviewers` упал так, запоминается в
   кеше аккаунта (до рестарта worfy): следующие чтения его PR сразу идут лёгким запросом. Страница со смесью
   репозиториев делится так, чтобы PR остальных репозиториев читались полным запросом. Как именно — решение агента,
   в «Итог».
4. **PR search** (`src/main/github/pr-search.ts`) получает то же поведение: он читает через `detailsArgs` с `-i`, и
   ошибка там приходит в теле ответа — разбор агента, в «Итог».
5. Другие внутренние ошибки GitHub без `requiredReviewers` в запросе не маскируются: только один повтор лёгким запросом.

## Где в коде

- `src/main/github/inbox.ts` — `PULL_FIELDS`/`BASE_RULES` (`:82-99`), `detailsArgs` (`:123-128`), схема правила
  (`:150-175`), `failureOf` (`:335-339`), `readPage` (`:830-858`), кеш аккаунта (`AccountCache`, `:405-415`)
- `src/main/github/pr-search.ts` — `pullArgs` (`:55-58`) и чтение подробностей
- `src/shared/github/approvals.ts` — без изменений, если `moreRules` хватает
- test-ы по имени (grep `detailsArgs`, `PULL_FIELDS`, `requiredReviewers`): `test/contract/pr-inbox*.test.ts`,
  `test/contract/pr-inbox-approvals.test.ts`, test-ы PR search; новые случаи рядом с test-ами 502/504 и NOT_FOUND
- `docs/features/` — страница PR inbox (абзац о чтении подробностей и ошибках), только английская (ADR-0088)

## Готово, когда

- [ ] Test (inbox): gh-stand-in отвечает «Something went wrong while executing your query» на запрос с
      `requiredReviewers` для PR репозитория A и нормально — на лёгкий запрос → чтение удачно, PR A в снимке с
      `moreRules: true`, решение из `reviewDecision`; PR репозитория B читаются полным запросом; второе чтение не
      шлёт полный запрос для A. Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts` exit 0 · mac - · 30531ceb0fadbb10343f54de98bc76b8c1998d3e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts` exit 0 (round 2) · mac - · 4d57a380c239419f0907fc9c30a4ac280874e3d6
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48349361379/job/148476199784 · ci - · e98ac23fbc97b3fdf185414e38bbcc45a02404a5
- [ ] Test (inbox): лёгкий запрос тоже падает → чтение падает с ошибкой GitHub, как сейчас; другая ошибка (не
      «Something went wrong») не вызывает лёгкий запрос. Красный до правки там, где поведение новое.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts` exit 0 · mac - · 30531ceb0fadbb10343f54de98bc76b8c1998d3e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts` exit 0 (round 2) · mac - · 4d57a380c239419f0907fc9c30a4ac280874e3d6
  - evidence: review pass · PR #2864 · - - · e98ac23fbc97b3fdf185414e38bbcc45a02404a5
- [ ] Test (PR search): PR вне inbox из репозитория A читается лёгким запросом и показывается. Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts` exit 0 · mac - · 30531ceb0fadbb10343f54de98bc76b8c1998d3e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts` exit 0 (round 2) · mac - · 4d57a380c239419f0907fc9c30a4ac280874e3d6
  - evidence: review pass · PR #2864 · - - · e98ac23fbc97b3fdf185414e38bbcc45a02404a5
- [ ] Страница PR inbox в `docs/features/` говорит о новом поведении.
  - evidence: commit pass · worfy-polish/235: finish the light details query — PR search test checks the next read, feature page, result · - - · 30531ceb0fadbb10343f54de98bc76b8c1998d3e
  - evidence: commit pass · worfy-polish/235: GitHub's timeout answer stays a timeout, never the light query · - - · 4d57a380c239419f0907fc9c30a4ac280874e3d6
  - evidence: review pass · PR #2864 · - - · e98ac23fbc97b3fdf185414e38bbcc45a02404a5
- [x] (вручную) Orchestrator проверил на настоящих репозиториях того Project-а после merge: лёгкий запрос отвечает exit
      0, вид Pull requests не пишет «The last read failed»
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-12: теперь работает · mac stable · dafb4467b499b14a1feac5ce1582b396ff1616ec

## Итог

Код — ветка `worfy-polish/235`.

- **Лёгкий запрос.** `src/main/github/inbox.ts`: `PULL_FIELDS` строится из `pullFields(true)`, рядом
  `PULL_FIELDS_LIGHT` — тот же запрос без `requiredReviewers { minimumApprovals }`. `detailsArgs(page, reviewers)`
  выбирает один из двух. Внутреннюю ошибку GitHub узнаёт `isGithubInternalError` по тексту «Something went wrong while
  executing your query».
- **Как делится страница (решение агента, пункт 3).** `readPage` при такой ошибке на странице из нескольких
  репозиториев читает её заново по репозиториям (`byRepository`), каждый полным запросом. Страница одного
  репозитория, которая снова упала так, — один раз лёгким запросом. Ответил — репозиторий попадает в `lightRepos`
  кеша аккаунта (до рестарта worfy). Дальше PR такого репозитория отделяются от страницы и сразу идут лёгким
  запросом, остальные — полным. Цена первого чтения страницы со смесью: одна упавшая страница плюс по запросу на
  репозиторий плюс лёгкий; дальше лишних вызовов нет. Лёгкий запрос тоже упал — ошибка чтения как раньше. Другая
  ошибка GitHub лёгкий запрос не вызывает (пункт 5).
- **«Решает GitHub» (пункт 2).** PR, прочитанный лёгким запросом, получает `moreRules: true` у каждого правила
  PULL_REQUEST (`toPull`, `readPull(repo, raw, reviewers)`): `approvalsOf` берёт решение из `reviewDecision`.
  `src/shared/github/approvals.ts` не менялся.
- **PR search (пункт 4).** `src/main/github/pr-search.ts` читает с `-i`, gh выходит с кодом 1, а ошибка лежит в теле
  ответа без `data`. Разбор: `data == null`, и текст `githubWords(answer)` плюс `answer.reason` проходит через
  `isGithubInternalError`. Дальше то же деление по репозиториям и лёгкий запрос; свой `lightRepos` по аккаунту живёт
  в `PrSearch` (у него нет кеша inbox), тоже до рестарта.
- **Test-ы.** gh-stand-in (`test/fixtures/gh/gh-stub.mjs`) понимает `internalError` у PR: отвечает
  `{"errors":[{"message":"Something went wrong…"}]}` без `data` и выходит с кодом 1 — на запрос с `requiredReviewers`,
  а с `always` на любой. Новые случаи: два в `test/contract/pr-inbox.test.ts` (рядом с 502/504), один в
  `test/contract/pr-search.test.ts`. Все три красные на коде `origin/main` и зелёные после правки. Mutant-ы (каждый
  красный): без `moreRules: true` у лёгкого чтения; без записи в `lightRepos` inbox; `isGithubInternalError`, который
  узнаёт и «Resource limits»; без записи в `lightRepos` PR search (этот выжил на первой версии test-а PR search —
  test дописан: повторное чтение шлёт только лёгкий запрос).
- **Документ.** `docs/features/pr-inbox.md`, раздел «How it works» — абзац о внутренней ошибке GitHub и лёгком
  запросе (только английская страница, ADR-0088).
- **Раунд 2 (review REJECTED).** Timeout GitHub-а начинается теми же словами («Something went wrong while executing
  your query. This may be the result of a timeout, or it could be a GitHub bug.», HTTP 502, 504 или 200), и
  `isGithubInternalError` принимал его за ошибку required reviewers: разовый timeout делал репозиторий лёгким до
  рестарта. Теперь `isGithubInternalError` ложен, когда `failureOf` видит timeout: страница делится пополам, как
  раньше, а в PR search остаётся уведомление `failed`. Новые test-ы: timeout в inbox и в PR search (оба красные на
  коде раунда 1); в PR search ещё один test — лёгкий запрос тоже падает: уведомление `failed`, а следующее чтение
  снова начинается с полного запроса. Mutant без `!light` в `pr-search.ts` теперь красный (зацикливается, test
  упирается в timeout).
- Пункт 5 «Готово, когда» (проверка на настоящих репозиториях) — ручной, за Orchestrator-ом после merge.

