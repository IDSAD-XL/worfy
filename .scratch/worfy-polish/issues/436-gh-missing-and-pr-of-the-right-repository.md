# 436 — `gh` не установлен — это не отказ во входе; `PR: #N` ведёт в репозиторий Ticket-а

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 9 test files of review round 1: exit 0; 17 of the new tests red without the fix · mac - · 6831a96b0c5ac9499f765fb039e31aea96b841b9
- [x] Прежние test-ы зелёные, mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 114 test files of the touched modules: exit 0; 20 mutants red, `pnpm lint` exit 0 · mac - · 2323be6c5a0ba42b058557155114bfc138094fec
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 222 test files of the touched modules: 5 files red under load, exit 0 on their rerun; 20 mutants red, `pnpm lint` and `pnpm typecheck` exit 0 · mac - · 6831a96b0c5ac9499f765fb039e31aea96b841b9
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3440 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/github/prs.ts` (`accountAuth`), `github-health.ts`, `src/main/stories/by-button.ts`, `src/renderer/canvas/actions/TicketStory.tsx`, `src/renderer/acceptance/AcceptanceView.tsx`

## Итог

Оба пункта подтвердились: красные test-ы написаны до исправления.

**1. `gh` не ответил — это не отказ во входе**

- `accountAuth` (`src/main/github/prs.ts`) пишет «no gh login for …» только на собственный ответ gh «no oauth token found …». Любой другой сбой теперь «gh auth token -u <login> failed: <причина>». Поэтому PR badge показывает `gh unavailable`, PR inbox — «The last read failed: …», и Health check от них не краснеет.
- Когда gh не уложился во время, причина теперь «gh gave no answer in 30 s». Раньше был текст Node «Command failed: gh …». Это меняется для всех вызовов gh через `ghRunner`.
- Строка GitHub access в Health check проверяет вход сама (`src/main/first-run/checks.ts`). Отсутствие gh она различала и раньше, а timeout показывала как «no gh login». Теперь это `unknown`, «Couldn't check: …».
- Codex Session, начатая без токена, красила ту же строку при любой причине (`appGithubFailure` в `src/main/vendors/codex/session.ts`). Теперь только при отказе во входе; сообщение в самой Session осталось. В прежнем test-е этой строки (`test/contract/project-of-folder-places.test.ts`) выдуманная причина «signed out» заменена на настоящую.
- Поиск в Pull requests (`src/main/github/pr-search.ts`, список и один PR) тоже звал отказом во входе любой сбой `accountAuth`. Теперь это notice `failed` с причиной, `sign-in` — только при отказе во входе.
- Нет папки, в которой запускают gh (клон удалён или перенесён): `ghRunner` писал «gh not found», потому что система отвечает ENOENT и на программу, и на папку. Теперь «the folder … does not exist: gh cannot run there».
- Просроченный вход (gh даёт токен, GitHub отвечает 401) остался `GitHub sign-in`.

**2. Голый `PR: #N` — PR репозитория из `Repo:`**

- Правило одно: `ticketPrsOf` в `src/shared/workflow/types.ts`. Его берут обзор Epic-а (там была своя копия), кнопка Code story, сборка story и Acceptance. `src/shared/pr-inbox/rows.ts` не тронут: он ищет PR во всех репозиториях Ticket-а, это шире.
- Code story на карточке строит PR репозитория `lib`, и в запрос идёт файл Ticket-а этого PR.
- Open PR в Acceptance не открывает чужой PR. Страницу другого репозитория окно не знает (`repoUrl` — страница репозитория корня), поэтому для такого Ticket-а кнопки нет, как и ссылки на вкладке Work обзора Epic-а. К этому PR ведёт Open Ticket, затем Open PR на карточке. Свой ли это репозиторий, Acceptance решает по папке клона, а не по имени на GitHub.
- В Project-е из одного репозитория голый `PR: #N` — всегда его PR, как бы ни звала его строка `Repo:` и как бы ни называлась папка. В первом круге это было не так: с Profile единственный репозиторий назван по папке, и Code story отвечала «is not a repository of this Project».
- Явный `PR: lib#212` в таком Project-е больше не читается как его собственный PR 212. В первом круге его принимала за свой кнопка Code story, а код story с `PR -` и Open PR в Acceptance — и до этого Ticket-а. Теперь story по нему не строится, код показан без привязки к commit-у, кнопки Open PR нет.
- Пока main не ответил, сколько в Project-е репозиториев, кнопки Code story у Ticket-а с `Repo:` и без файла story нет.
- Нашлись ещё два места с запросом по `PR:` Ticket-а, для story с `PR -`: код шага story в Silent mode (`src/main/stories/code.ts`) и вопрос к story (`src/main/ipc/stories.ts`). gh и git теперь работают в клоне репозитория Ticket-а.

Не тронуто:

- Номер PR, записанный в заголовке самой story, читается в корне Project-а: репозитория в заголовке нет.
- Ссылки `PR #N` и SHA в строках Evidence ведут в репозиторий корня.
- Главы Epic story — записанный предел.
- Вкладка Work обзора Epic-а сравнивает имя с GitHub, как раньше: при открытии она не вызывает ни одного channel-а.

Проверено в первом круге: 15 новых test-ов красные без исправления; изменённые test-файлы с `--repeats 9`, 114 test-файлов затронутых модулей, `pnpm typecheck` и `pnpm lint` зелёные; 20 mutant-ов красные.

Проверено во втором круге: 17 новых test-ов красные без исправления; изменённые test-файлы с `--repeats 9`, 222 test-файла затронутых модулей (5 файлов упали под нагрузкой, почти все по timeout; повтор зелёный), `pnpm typecheck` и `pnpm lint` зелёные; 20 mutant-ов красные.

Не проверялись окно Electron, e2e, настоящий gh и Windows; gate fast не запускался, полный run делает CI.
