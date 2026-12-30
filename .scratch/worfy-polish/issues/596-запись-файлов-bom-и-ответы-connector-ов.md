# 596: Файлы пишутся с повтором, BOM читается, отказ connector-а назван верно

Type: task
Status: done 2026-12-30T05:31Z
PR: #3666
Blocked by: None — can start immediately
Source: остатки review 546, 544, 553 (строки перечитать перед правкой)

Кто: агент. Глубина review — `medium`.

## Что случилось

- Windows держит файл открытым, и rename не проходит с первого раза. Повтор есть не везде: нет в code-map, worktree-lock, review-history, pr-reply-draft и в hooks Harness-а. Общий повтор — ticket 546.
- `settings.json` и `profile.json`, сохранённые редактором с BOM, не читаются.
- `src/main/ipc/first-run.ts` (около `:102`) берёт `HOME`; на Windows его может не быть.
- `src/main/integrations` или `src/main/mcp`, файл `proxy.ts` (около `:726`): отказ самого сервиса с кодом -32000 и отказ после 401 с неудачным входом описаны чужими словами; около `:268` — отказ TLS назван «нет сети».
- `zod` 4.6.5: npm audit называет версии ниже 4.6.6 уязвимыми. Поднять до исправленной.

## Что получает человек

Сохранение на Windows не срывается из-за антивируса. Файл из Notepad читается. Отказ Slack или Jira говорит, что случилось: сервис отказал, вход истёк или сертификат не принят.

## Решения

- Hooks Harness-а не могут брать код из `src`: у них свой общий helper, если он уже есть; второго не заводить.
- Обновление `zod` — отдельный commit. Изменились тексты ошибок — test-ы смотрят на вид ошибки, а не на текст.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/json-bom.test.ts test/contract/first-run-home-folder.test.ts test/unit/integration-service-text.test.ts --repeats 9` exit 0 · mac - · d7fb37ec8e499e8af4f0584ac83aa2a7d7f73b5c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-quit.test.ts` exit 0 · mac - · d7fb37ec8e499e8af4f0584ac83aa2a7d7f73b5c
  - evidence: test-run pass · `bash harness/bin/tests/code-map.test.sh` exit 0 · mac - · d7fb37ec8e499e8af4f0584ac83aa2a7d7f73b5c
  - evidence: test-run pass · `bash harness/bin/tests/review-history.test.sh` exit 0 · mac - · d7fb37ec8e499e8af4f0584ac83aa2a7d7f73b5c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-pr-reply-draft.test.ts test/contract/gate-failures-rerun.test.ts --repeats 9 -t 'pr-reply-draft|a rerun file another process has open'` exit 0 · mac - · 3395d065f379e1c645f7ccf924dd3d11d440eaa6
  - evidence: test-run pass · `bash harness/bin/tests/qmd-collections.test.sh` exit 0 · mac - · 3395d065f379e1c645f7ccf924dd3d11d440eaa6
  - evidence: review pass · PR #3665 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] `pnpm install --frozen-lockfile` — exit 0; в lockfile изменился только `zod`.
  - evidence: test-run pass · `pnpm install --frozen-lockfile` exit 0 · mac - · d7fb37ec8e499e8af4f0584ac83aa2a7d7f73b5c
  - evidence: review pass · PR #3665 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Страницы `docs/features` и русские верны.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · d7fb37ec8e499e8af4f0584ac83aa2a7d7f73b5c
  - evidence: review pass · PR #3665 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] CI PR-а зелёный.

## Итог

- **До кода.** Один запрос qmd: `docs/features/harness.md` (повтор rename на Windows), worfy-polish/357, worfy-pr-review/08, worfy-windows/33. Запрета на решение ниже там нет.
- **Rename с повтором.** `code-map`, `worktree-lock`, `review-history` (три места), `pr-reply-draft`, `qmd-collections` (Profile), `gate-failures rerun` и hooks `calls.mjs`, `hook-cache.mjs`, `gate-failures.mjs` пишут через общий `harness/lib/rename-busy.cjs` из ticket-а 546. Второго helper-а нет. У него появился необязательный вопрос `still` перед каждой попыткой: пока черновик ответов занят, человек может поправить его в worfy, и `pr-reply-draft` такую правку не затирает. Если черновик в этот момент нельзя и прочитать, попытка считается занятой: rename в ней нет, скрипт ждёт дальше. После неудачи временный файл удаляется.
- **BOM.** В `src` чтение идёт через новый `src/main/storage/json-text.ts`: `settings.json` Claude Code, настройки Project-а, Profile, входящие PR, копии при переезде Harness-а. В Harness знак снимают `profile`, `profile-set`, `start-context`, `qmd-collections`, `qmd-install`, `project-connect --remove` и `lib/qmd-copy.cjs`. Обратно файл пишется без знака.
- **`first-run.ts`.** Отсутствие `HOME` вреда не приносило: запасное значение там было. Сломан был другой случай: Git Bash даёт `HOME=/c/Users/user`, и на Windows такой папки нет. Теперь папку выбирает общий `homedirIn`, который при этом берёт `USERPROFILE`.
- **Отказ TLS.** Непринятый сертификат: «The certificate of <host> was not accepted: <code>», со своим советом в Health check. Неудачный handshake: «No secure connection to <host>: <code>». Ни один не говорит, что вызов мог выполниться.
- **Код -32000 от самого сервиса** — отказ сервиса, его слова доходят до агента. Собственный -32000 библиотеки MCP SDK (соединение закрылось) отличается только текстом «Connection closed», по нему он и узнаётся. Следующий вызов, как и раньше, открывает новое соединение: сервис, который забыл прежнее, мог бы отвечать так всегда.
- **Отказ 401, после которого вход не удался.** Есть refresh token: «the sign-in could not be refreshed: …», вход сохранён. Нет: `Sign-in needed`. Второго предложения «The service may have run the call» здесь больше нет: сервис вызов отверг.
- **`zod` 4.6.6** — первая версия, которую npm audit считает исправленной (GHSA-mrhx-c7xc-m3w5), отдельный commit. В lockfile изменились только строки с `zod`. Своего test-а нет: доказательство — `pnpm audit`, до правки `zod` в нём был, после нет. В `insights-server/package.json` уже 4.6.7, файл не менялся.
- **Страницы.** Дополнены `integrations.md` и `harness.md`, английские и русские.
- **Осталось за рамками.** Rename без повтора: `index.yml` поиска qmd в `bin/qmd-collections` (`writeIndex`; Profile там уже с повтором), `bin/qmd-install`, `bin/wave-brief`, `lib/workflow-move.cjs`, в main — `src/main/storage/json-file.ts` и другие. Вид Jira (`src/main/jira/client.ts`) при непринятом сертификате по-прежнему советует проверить сеть, а `signInWayOf` в `oauth.ts` говорит «the server did not answer». `pnpm audit` называет и другие пакеты, среди критических `vite` и `cross-spawn`.
- **Красное на этом Mac не из-за правки.** Test-ы, которые ждут событий файловой системы (`workflow-reader`, `docs`, `results-list`, `acceptance-service`, `harness-script-env`, `workflow-stages`, `docs-folder-later`, `transcript-index`): набор упавших каждый раз другой, на прежнем коде тоже (9 из 495, с правкой 10).
- **Не проверено.** Настоящая Windows (занятый файл заменён отказом rename, Git Bash — подменой платформы), настоящие Slack и Jira, e2e, gate fast (весь набор test-ов на этом Mac агентам запрещён).
