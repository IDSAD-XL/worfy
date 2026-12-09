# 235 — PR inbox и PR search: подробности PR читаются, когда GitHub падает на required reviewers ruleset-а

Type: bug
Status: claimed 2026-12-09T16:04Z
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
- [ ] Test (inbox): лёгкий запрос тоже падает → чтение падает с ошибкой GitHub, как сейчас; другая ошибка (не
      «Something went wrong») не вызывает лёгкий запрос. Красный до правки там, где поведение новое.
- [ ] Test (PR search): PR вне inbox из репозитория A читается лёгким запросом и показывается. Красный до правки.
- [ ] Страница PR inbox в `docs/features/` говорит о новом поведении.
- [ ] Orchestrator проверил на настоящих репозиториях того Project-а после merge: лёгкий запрос отвечает exit 0, вид
      Pull requests не пишет «The last read failed» (manual)
  - needs: mac stable

## Итог

