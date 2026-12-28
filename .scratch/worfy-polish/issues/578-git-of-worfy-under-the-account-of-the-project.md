# 578: git worfy ходит на GitHub под аккаунтом Project-а

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: None — can start immediately
Source: владелец, 2026-12-28, снимок экрана Schedules: первый запуск Schedule в Project-е с другим GitHub-аккаунтом кончился ошибкой

**Что не так.** У Project-а в Profile стоит `github.account`, и это не тот аккаунт, который `gh` считает активным на компьютере. Schedule готовит worktree-ы: `git fetch` и `git ls-remote` идут в окружении login shell (`shellGit` в `src/main/schedules/app.ts`), и credential helper `gh` отдаёт token активного аккаунта. GitHub отвечает «Repository not found», запуск кончается за две секунды, Session не начинается. Проверено только на чтение: с активным аккаунтом все repository Project-а отвечают exit 128, с аккаунтом из Profile exit 0.

То же место есть у фонового чтения главной ветки (`src/main/workflow/fetch.ts`) и у проверки релизов библиотеки (`src/main/workflow/release.ts`): там ошибка молчит, и человек видит старые данные.

**Что сделать.**

1. git, который worfy сама запускает по сети в repository Project-а, идёт под аккаунтом из Profile (`github.account`): token берётся так же, как для `gh` (`accountAuth` в `src/main/github/prs.ts`), и живёт только в окружении одного дочернего процесса. Его нет в аргументах, в log, в тексте ошибки и в config git. Для GitHub Enterprise Server работает тоже.
2. Одно место для всех таких вызовов: Schedules (один repository и несколько), фоновый fetch, релизы. Найди остальные вызовы git по сети (`fetch`, `ls-remote`, `clone`, `push`) и назови каждый: исправлен или почему не нужен (обновление самой worfy ходит в свой repository).
3. Без `github.account` всё как сейчас. Remote по ssh и не на GitHub: как сейчас, token туда не уходит, в том числе при `url.<…>.insteadOf` и redirect.
4. Session запуска по расписанию: проверь, под каким аккаунтом в ней работают `gh` и `git`. Если под активным, а не под аккаунтом Project-а, то ревью чужого PR упадёт следующим шагом. Для чата Assistant-а это решено в 556 (shims `gh` и `git`); обычные Session этого Ticket-а меняй только если решение то же и безопасно, иначе опиши в «Итог».
5. Текст ошибки. Когда GitHub отвечает «Repository not found» или 403, человек видит, под каким аккаунтом worfy спрашивала и что сделать: например `GitHub did not show <repo> to <login>: check the account of the Project`. Когда аккаунт Profile не вошёл в `gh`, так и сказано, с командой входа.
6. Запуск, который кончился до начала Session, не пишет под собой «Session not found»: Session не было. Строки об этом нет, или сказано «No Session was started».
7. Запуск нужен только в тех repository, что названы Profile-ом. Когда один из них недоступен, сообщение называет его; остальное поведение «всё или ничего» не меняется.

## Готово, когда

- [ ] Schedule в Project-е с `github.account`, который не активен в `gh`, готовит worktree-ы и начинает Session (test с подменой `gh` и git-сервером на этой машине, без сети).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts` exit 0 · mac - · 4fe4ef8f4d6fe35a4f26db4fade6843c8efd64ee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts --repeats 9` exit 0 after the review · mac - · d01c3d780787e5781386234dd060bf689cc81ca6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts test/unit/account-git.test.ts` exit 0 after the second review · mac - · 9c03d5f99be83fef81279120f1c11b3dbf2f8a53
  - evidence: review pass · PR #3624 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Token не попадает в аргументы, log, ошибки, config и на другой host; есть test на каждый путь.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts` exit 0 · mac - · 4fe4ef8f4d6fe35a4f26db4fade6843c8efd64ee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts --repeats 9` exit 0 after the review · mac - · d01c3d780787e5781386234dd060bf689cc81ca6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts test/unit/account-git.test.ts` exit 0 after the second review · mac - · 9c03d5f99be83fef81279120f1c11b3dbf2f8a53
  - evidence: review pass · PR #3624 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Фоновый fetch и релизы идут под тем же аккаунтом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts` exit 0 · mac - · 4fe4ef8f4d6fe35a4f26db4fade6843c8efd64ee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts --repeats 9` exit 0 after the review · mac - · d01c3d780787e5781386234dd060bf689cc81ca6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts test/unit/account-git.test.ts` exit 0 after the second review · mac - · 9c03d5f99be83fef81279120f1c11b3dbf2f8a53
  - evidence: review pass · PR #3624 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Ошибка называет аккаунт и шаг, «Session not found» под таким запуском нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts test/unit/schedules-view.test.tsx` exit 0 · mac - · 4fe4ef8f4d6fe35a4f26db4fade6843c8efd64ee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts --repeats 9` exit 0 after the review · mac - · d01c3d780787e5781386234dd060bf689cc81ca6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts test/unit/account-git.test.ts` exit 0 after the second review · mac - · 9c03d5f99be83fef81279120f1c11b3dbf2f8a53
  - evidence: review pass · PR #3624 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Список всех вызовов git по сети с решением по каждому в «Итог».
  - evidence: commit pass · the table of the git calls over the network in the ticket · - - · 4fe4ef8f4d6fe35a4f26db4fade6843c8efd64ee
  - evidence: review pass · PR #3624 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] CI green.

## Где в коде

- `src/main/schedules/app.ts`, `run.ts` (`gitRun`, `startOf`), `repositories.ts`
- `src/main/workflow/fetch.ts`, `release.ts`
- `src/main/github/prs.ts` (`accountAuth`), `accounts.ts`, `auth-diagnosis.ts`, `ssh-host.ts`
- `src/renderer/schedules/` — история запусков
- `docs/features/schedules.md`, `docs/features/ru/schedules.md`

## Итог

**Что изменилось для человека.** Schedule в Project-е с другим аккаунтом GitHub готовит worktree-ы и начинает Session, какой бы аккаунт ни был активным в `gh`.
Фоновый fetch главной ветки и поиск tag-а релиза идут под тем же аккаунтом. Если GitHub отказал, причина называет repository, аккаунт и шаг, например
`GitHub did not show acme/shop to alice: check the account of the Project (Edit profile, GitHub account)`, а за ней идут слова git. Под запуском, который кончился до
Session, теперь написано «No Session was started».

**Как сделано.** Одно место: `src/main/github/account-git.ts`, экземпляр приложения в `src/main/github/account-git-app.ts`. Token даёт тот же `accountAuth`, что и для `gh`.

- Token стоит в переменной `WORFY_GIT_TOKEN` одной команды git и её дочерних процессов. Рядом, через `GIT_CONFIG_COUNT`, стоит credential helper, который печатает эту переменную по имени.
  В аргументы и в config token не попадает; если бы git назвал его в тексте ошибки, он заменяется на `[token]`.
- Helper привязан к `https://<host>`. После redirect на другой host, для submodule и второго remote на другом host git спрашивает собственные helper-ы человека. Адрес берётся после
  `url.<…>.insteadOf` (`git remote get-url`).
- Для этой команды выключены: `GIT_TRACE*` и `GIT_CURL_VERBOSE`, hooks repository, fsmonitor, фоновое обслуживание git, helper-ы человека для этого host (иначе keychain сохранил бы token).
- Token получает только https на обычном порту, без пароля в адресе, на github.com или на host-е, где у `gh` есть логин этого аккаунта (GitHub Enterprise Server). Без
  `github.account`, по ssh, http и на другом сервере окружение то же, что было, и `gh` не спрашивается.
- У `gh` нет логина аккаунта или Profile не читается: git идёт как раньше, потому что публичному repository этого хватает. Причина и команда входа появляются, только когда сервер отказал.
- После отказа и аккаунту, и логину человека запуск кончается сразу: без второго вопроса серверу и без ложного «offline».
- Checkout worktree тоже идёт под аккаунтом: в partial clone и с Git LFS он берёт файлы с сервера.

**После review (один med и три low, взяты все).**

- Отказ с token-ом аккаунта (token отозван, repository или submodule ему не виден): та же команда идёт ещё раз в окружении человека, за остаток того же предела времени. Успех там
  считается успехом, а причина с аккаунтом появляется, только если отказано и там. Другие ошибки не повторяются.
- Перед второй попыткой `worktree add` убираются только worktree и ветка, которые сделала эта же команда. Если папка осталась, второй попытки нет. Checkout начинает с того логина, который открыл fetch.
- Первый fetch уже передвинул ref-ы, и git во второй раз не зашёл бы в submodule. Поэтому вторая попытка называет ему те submodule, которые git перечислил как неудавшиеся.
- Причина называет submodule, а не repository Project-а. Отказ другого сервера сказан словами git, без аккаунта.
- Предел команды считается после вопроса Profile и `gh`.
- Test-ы держат и очистку текста от token-а (сервер повторяет пароль в ответе), и настройки fsmonitor, gc, maintenance.

**После второго review (два med и два low, взяты все).**

- Submodule, который не виден ни одному логину, Schedule не останавливает: сервер спрашивается и fetch повторяется, как без аккаунта. Сразу кончается только запуск, которому отказал сам repository remote-а.
- Если у человека нет своего логина, слова git «unable to get password from user» тоже считаются отказом: причина с аккаунтом и `gh auth login` не теряется.
- Какой логин открыл сервер, помнит каждый запуск сам и отдельно для каждого remote.
- Вторая попытка не открывает окна Git Credential Manager (`GCM_INTERACTIVE=never`, `credential.interactive=false`).
- `withAccess` вынесен в `src/main/github/git-access.ts` без import-ов: иначе fetch тянул за собой части приложения, и `test/unit/terminal-shell.test.ts` становился красным.

**Все вызовы git по сети:**

| Где | Команда | Решение |
|---|---|---|
| `src/main/schedules/run.ts` | `ls-remote`, `fetch` (два места), `worktree add` (один repository и несколько) | Исправлено |
| `src/main/workflow/fetch.ts` | `fetch` главной ветки | Исправлено |
| `src/main/workflow/release.ts` | `ls-remote --tags` | Исправлено. `npm view` рядом не git |
| `src/main/update/build.ts` | `fetch`, `clone` | Не нужно: Update ходит в repository самой worfy, намеренно без token-ов |
| `harness/bin/qmd-sync-main`, `harness/bin/qmd-refresh`, `harness/lib/qmd-copy.cjs` | `ls-remote`, `fetch`, `clone` | Уже под аккаунтом Profile (`gitAuth`), только github.com |
| `harness/bin/land`, `wave-gate`, `preflight` | `fetch`, у `land` ещё `push` | Приложение их не запускает: они идут из Session, где есть `GH_TOKEN` аккаунта |
| `scripts/ci-scope.mjs` | `fetch` | Только CI |

Других `fetch`, `ls-remote`, `clone`, `push`, `pull` в `src/main` поиск не нашёл; `remote get-url` локальный.

**Session запуска по расписанию (пункт 4).** Проверено по коду и одним локальным запуском `profile` на выдуманном Project-е: аккаунт находится и в worktree одного repository, и в
папке запуска над несколькими. Claude Code получает `GH_TOKEN` аккаунта перед каждой командой Bash (hook `gh-token-env`), Codex получает его при старте; `gh auth git-credential` отдаёт его
git. Поэтому обычные Session не менялись. Остаются два случая, оба были и раньше:

- на GitHub Enterprise Server hook спрашивает `gh` без `--hostname`, и Session идёт под активным аккаунтом;
- если git человека пользуется другим helper-ом (например keychain), git в Session идёт под его логином.

**Предел.** Запись того же host в `~/.netrc` или `http.extraHeader` в настройках git человека идут раньше аккаунта Project-а. Записано в коде и в документации.

**Что найдено до работы.** ADR-0020 и ADR-0042 (аккаунт через `GH_TOKEN` из `gh auth token -u`), `docs/lessons/ci-merge.md` (git на `origin` идёт под аккаунтом Project-а), 556 (shims для чата
Assistant-а). ADR-0107 описывает fetch с окружением login shell; сам ADR не менялся.

**Red без исправления.** 12 намеренных поломок (`account-git.ts`, `run.ts`, `fetch.ts`, `ScheduleHistory.tsx`) по одной: каждая даёт красный test. Checkout нескольких repository сначала
оставался зелёным, для него добавлен test. После review ещё 16 поломок нового кода: каждая даёт красный test.

**Найдено общими test-ами по пути.** Экземпляр приложения сначала лежал в `src/main/ipc/`, где каждый файл обязан быть модулем handler-ов: worfy не запустилась бы. Это показал
`test/unit/process-gone.test.ts`; файл перенесён в `src/main/github/account-git-app.ts`.

**Не проверено здесь:** настоящий GitHub, настоящие Git LFS и partial clone, Windows и git 2.56 (это делает CI).
