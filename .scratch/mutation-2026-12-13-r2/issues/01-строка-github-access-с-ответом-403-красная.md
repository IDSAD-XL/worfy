# 01 — Строка GitHub access первого запуска красная, когда GitHub отвечает на репозиторий 403

Type: task
Status: done 2026-12-13T05:36Z
PR: #2928
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `9bd6ece6f` проверка первого запуска (Getting started, раздел Health) строит строку GitHub access Project-а:

- `src/main/first-run/checks.ts:620` — `askRepo` спрашивает `gh api -i repos/<owner>/<repo>` и отдаёт ответ в
  `repoAccess` (`src/main/github/auth-diagnosis.ts:143`). Ответ 403 без признаков rate limit там становится
  `{ kind: 'refused', status: 403 }` (`:156`).
- `src/main/first-run/checks.ts:705` — `githubAccess` (с `:666`) собирает в `denied` репозитории с `no-access` (404) и
  `refused`; для них строка `fail` с текстом «no access to <repo> (HTTP 403) as <кто>» (`:707`, `:710`).

Выживший mutant: из условия `denied` убрано `each.access.kind === 'refused'`. Test-ы остаются зелёными: test 404 есть
(`test/contract/health-github-access.test.ts:173`), test-а 403 нет. С таким кодом репозиторий, на который GitHub
отвечает 403, проходит мимо `denied`, и строка становится `ok` (`:716`) или `warn` (`:723`). Человек видит зелёную
проверку, хотя его аккаунт GitHub не может читать репозиторий Project-а (чужой аккаунт, отозванный доступ), и узнаёт об
этом только по сбою PR inbox или push.

## Что делаем

Добавить test в `test/contract/health-github-access.test.ts`, рядом с test-ом 404 (`:173`): stand-in gh
(`test/contract/gh-world.ts`, `StubRepos` принимает HTTP status на login, `:18-19`) отвечает 403 на `acme/app` для
аккаунта Project-а. Ожидается строка `status: 'fail'`, `severity: 'critical'`, detail
«no access to acme/app (HTTP 403) as …».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Рядом открыт Ticket `worfy-auth-check/06` (разбор ответа GitHub SSO): он меняет тот же блок для 403 с заголовком
`X-GitHub-SSO` и пишет test в тот же файл. Этот Ticket — про 403 без такого заголовка; его test не должен зависеть от
текста SSO.

## Готово, когда

- [ ] Новый test в `test/contract/health-github-access.test.ts`: с mutant-ом «убрать `each.access.kind === 'refused'` из
      `denied`» (`src/main/first-run/checks.ts:705`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/health-github-access.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-github-access.test.ts` exit 1 with the mutant (refused dropped from denied, src/main/first-run/checks.ts:705), exit 0 without it · mac - · 0d75c8f7e9a75b79fdbf1dd2df6f76d3725f3bac
  - evidence: review pass · PR #2928 · - - · 783e7a379d1101038cbe47d11ca5ffc2d1611ae6
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-github-access.test.ts` exit 0, 26 tests; git diff shows only an added test · mac - · 0d75c8f7e9a75b79fdbf1dd2df6f76d3725f3bac
  - evidence: review pass · PR #2928 · - - · 783e7a379d1101038cbe47d11ca5ffc2d1611ae6
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 0d75c8f7e9a75b79fdbf1dd2df6f76d3725f3bac
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058272120/job/150908754476 · ci - · 783e7a379d1101038cbe47d11ca5ffc2d1611ae6

## Тесты

- `test/contract/health-github-access.test.ts` — критерии 1 и 2 (extend: рядом с test-ом 404, `:173`)

## Где в коде

- `src/main/first-run/checks.ts` — `askRepo` (`:620`), `githubAccess` (`:666`), `denied` (`:705`), строки `ok` (`:716`) и `warn` (`:723`), `githubAccessRow` (`:732`).
- `src/main/github/auth-diagnosis.ts` — `repoAccess` (`:143`), `refused` (`:156`).
- `test/contract/health-github-access.test.ts` — test 404 (`:173`).
- `test/contract/gh-world.ts` — `StubRepos` (`:18-19`).

## Итог

- Добавлен test `403 without a rate limit…` в `test/contract/health-github-access.test.ts:179`, сразу после test-а 404:
  stand-in gh отвечает 403 на `acme/app` для `alice` (без заголовков rate limit и без `X-GitHub-SSO`), строка должна
  быть `fail`, `critical`, detail — ровно `no access to acme/app (HTTP 403) as alice`.
- Код верен и сейчас: без mutant-а test зелёный (exit 0, 26 test-ов файла). Код не менялся.
- Названный mutant (убрать `each.access.kind === 'refused'` из `denied`, `src/main/first-run/checks.ts:705`) — test
  красный, exit 1: строка становилась `ok`.
- Ещё два mutant-а, оба красные (exit 1): текст отказа без `(HTTP <status>)` (`checks.ts:707`) и любой 403 как rate
  limit (`&&` → `||` в `repoAccess`, `src/main/github/auth-diagnosis.ts:155`).
- Существующие test-ы не тронуты. Gate не запускался (по брифу: на этом Mac он зависает); `pnpm lint` и
  `pnpm typecheck` — exit 0.
