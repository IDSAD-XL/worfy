# 436 — `gh` не установлен — это не отказ во входе; `PR: #N` ведёт в репозиторий Ticket-а

Type: task
Status: claimed 2026-12-25T04:21Z
Branch: worfy-polish/436
Blocked by: —
Source: проверка docs/features против кода, 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. В Profile задан `github.account`, а `gh` на машине нет, или `gh auth token` не ответил вовремя. Вместо `gh unavailable` человек видит `GitHub sign-in`, PR inbox пишет «GitHub refused the sign-in», строка GitHub access краснеет. `src/main/github/prs.ts:199` оборачивает любой сбой в «no gh login for …», `github-health.ts:24` принимает этот текст за отказ во входе. Слова «no gh login» остаются только там, где gh ответил, что такого входа нет. Страницы верны: `gate-and-github.md:702`, `:706-707`, `:937-938`, `pr-inbox.md:421-422`.
2. В Project из нескольких репозиториев Ticket с одной строкой `Repo: lib` и `PR: #12`: кнопка Code story берёт PR 12 первого репозитория (`TicketStory.tsx:34,44`, `src/main/stories/by-button.ts:177`, `:183`), Open PR в Acceptance открывает `/pull/12` репозитория корня (`AcceptanceView.tsx:296-297`). Голый номер относится к репозиторию из `Repo:`, как уже делают `src/shared/pr-inbox/rows.ts` и `src/shared/workflow/epic-overview.ts`: одно общее правило, не третья копия. Пройди и другие места, где из `PR: #N` получается адрес или запрос. Главы Epic story из первого репозитория — записанный предел, его не трогай.

Test не даёт gh и git дойти до github.com.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления; для 1: gh нет, timeout, gh есть без такого входа, вход просрочен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 10 changed test files: exit 0; 15 of the new tests red without the fix · mac - · 2323be6c5a0ba42b058557155114bfc138094fec
- [x] Прежние test-ы зелёные, mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 114 test files of the touched modules: exit 0; 20 mutants red, `pnpm lint` exit 0 · mac - · 2323be6c5a0ba42b058557155114bfc138094fec
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/github/prs.ts` (`accountAuth`), `github-health.ts`, `src/main/stories/by-button.ts`, `src/renderer/canvas/actions/TicketStory.tsx`, `src/renderer/acceptance/AcceptanceView.tsx`

## Итог

Оба пункта подтвердились: красные test-ы написаны до исправления.

**1. `gh` не ответил — это не отказ во входе**

- `accountAuth` (`src/main/github/prs.ts`) пишет «no gh login for …» только на собственный ответ gh «no oauth token found …». Любой другой сбой теперь «gh auth token -u <login> failed: <причина>». Поэтому PR badge показывает `gh unavailable`, PR inbox — «The last read failed: …», и Health check от них не краснеет.
- Когда gh не уложился во время, причина теперь «gh gave no answer in 30 s». Раньше был текст Node «Command failed: gh …». Это меняется для всех вызовов gh через `ghRunner`.
- Строка GitHub access в Health check проверяет вход сама (`src/main/first-run/checks.ts`). Отсутствие gh она различала и раньше, а timeout показывала как «no gh login». Теперь это `unknown`, «Couldn't check: …».
- Codex Session, начатая без токена, красила ту же строку при любой причине (`appGithubFailure` в `src/main/vendors/codex/session.ts`). Теперь только при отказе во входе; сообщение в самой Session осталось. В прежнем test-е этой строки (`test/contract/project-of-folder-places.test.ts`) выдуманная причина «signed out» заменена на настоящую.
- Просроченный вход (gh даёт токен, GitHub отвечает 401) остался `GitHub sign-in`.

**2. Голый `PR: #N` — PR репозитория из `Repo:`**

- Правило одно: `ticketPrsOf` в `src/shared/workflow/types.ts`. Его берут обзор Epic-а (там была своя копия), кнопка Code story, сборка story и Acceptance. `src/shared/pr-inbox/rows.ts` не тронут: он ищет PR во всех репозиториях Ticket-а, это шире.
- Code story на карточке строит PR репозитория `lib`, и в запрос идёт файл Ticket-а этого PR.
- Open PR в Acceptance не открывает чужой PR. Страницу другого репозитория окно не знает (`repoUrl` — страница репозитория корня), поэтому для такого Ticket-а кнопки нет, как и ссылки на вкладке Work обзора Epic-а.
- Project из одного репозитория, где `Repo:` не совпадает с именем на GitHub, работает как раньше.
- Нашлись ещё два места с запросом по `PR:` Ticket-а, для story с `PR -`: код шага story в Silent mode (`src/main/stories/code.ts`) и вопрос к story (`src/main/ipc/stories.ts`). gh и git теперь работают в клоне репозитория Ticket-а.

Не тронуто:

- Номер PR, записанный в заголовке самой story, читается в корне Project-а: репозитория в заголовке нет.
- Ссылки `PR #N` и SHA в строках Evidence ведут в репозиторий корня.
- Главы Epic story — записанный предел.

Проверено: 15 новых test-ов красные без исправления; изменённые test-файлы с `--repeats 9`, 114 test-файлов затронутых модулей, `pnpm typecheck` и `pnpm lint` зелёные; 20 mutant-ов красные.

Не проверялись окно Electron, e2e, настоящий gh и Windows; gate fast не запускался, полный run делает CI.
