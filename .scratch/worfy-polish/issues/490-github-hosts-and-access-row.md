# 490 — GitHub: origin через SSH alias и строка GitHub access у Project-а из нескольких репозиториев

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
Branch: worfy-polish/490
Blocked by: None — can start immediately
Source: scan модулей GitHub, 2026-12-26, `d6e58642a`, пункты 2 и 3; каждый показан красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **«The origin is not on a GitHub host» при SSH alias.** У человека с двумя аккаунтами в `~/.ssh/config` стоит `Host github.com-work`, origin — `git@github.com-work:demo-org/api.git`. `src/main/github/accounts.ts:171` сравнивает имя хоста буквально: Add project предлагает `local-green`, и Ticket-ы закрываются без PR; `remoteHosts` в `src/main/github/inbox.ts:1140` выбрасывает репозиторий из PR inbox. Хост ssh-адреса раскрывается через `ssh -G`, как в `sshAddress` файла `src/main/schedules/reach.ts` (одна общая функция, с пределом времени; ответ помнится). https-адрес и хост, который уже известен как GitHub, `ssh` не запускают. Нет `ssh` или он не ответил: всё как сейчас. Хост `ssh.github.com` (порт 443) — тоже github.com.
2. **Строка GitHub access зеленеет, хотя один репозиторий закрыт.** `src/main/github/github-health.ts:106` помнит отказ по Project-у, а `src/main/ipc/checks.ts:73` передаёт корень Project-а: репозиторий `web` отказал, следом ответил `api`, и строка говорит «works again». Отказы хранятся по паре «Project и папка», `reportOk` идёт, когда не осталось ни одного. Проверить всех, кто зовёт `failed`, `signInFailed` и `answered`: ни у кого строка не должна застрять красной (репозиторий убран из Project-а, папка названа по-разному).
3. **Строка GitHub access зеленеет без ответа gh и не краснеет второй раз.** Source: reading of main aff3e52b1, 2026-12-26.
   - `src/main/flight-recorder/github.ts:155` зовёт `health.answered(root)` и тогда, когда список веток пуст и gh не запускался: человек открывает Run без Ticket-ов, и отказ снят. Звать, только когда ответил хотя бы один вызов gh.
   - `src/main/github/github-health.ts:111` считает тот же текст повтором, хотя «Check again» уже вернул строку в `ok`: следующий такой же отказ оставляет её зелёной. Отказ — повтор, только пока строка красная.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; test не запускает настоящий `ssh` и не читает `~/.ssh`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/github-health.test.ts test/unit/read-checks.test.ts test/unit/ssh-host.test.ts test/contract/github-prs.test.ts test/contract/flight-recorder-github.test.ts test/contract/github-accounts.test.ts` exit 0 · mac - · 12a0ac63063ccbea1d527852b4dfadd34b8a9849
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/github-health.test.ts test/unit/github-health-app.test.ts test/unit/read-checks.test.ts test/unit/ssh-host.test.ts` after review round 1, exit 0 · mac - · ec02e8369f6ac97a7cd4654e34ceb281d334f2b6
  - evidence: review pass · PR #3507 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] Test-ы Add project, PR inbox, PR badges и Health check зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 21 files of Add project, PR inbox, PR badges, Health check, Flight recorder and Schedules, exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 12a0ac63063ccbea1d527852b4dfadd34b8a9849
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 24 files after review round 1, exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · ec02e8369f6ac97a7cd4654e34ceb281d334f2b6
  - evidence: review pass · PR #3507 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3507 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Итог

Закрыты все три пункта, каждый показан test-ом, красным на коде `aff3e52b1`.

1. **SSH alias** (`remoteOnGithub` в новом `src/main/github/ssh-host.ts`). Туда перенесена `sshAddress` из `reach.ts`, она теперь одна на всех. Add project, PR inbox и остальные читатели `remoteHosts` раскрывают имя через `ssh -G`; ответ, в том числе «ssh не ответил», помнится минуту, предел одного вызова 10 секунд. Регистр имени сохраняется: `Host` в `ssh/config` его различает. `reach.ts` спрашивает `ssh` каждый раз, как раньше. `ssh.github.com` считается github.com без запуска `ssh`.
2. **Отказ по папке** (`src/main/github/github-health.ts`). PR badges передают и корень Project-а, и папку репозитория. Папка сравнивается по настоящему пути. Когда ответила одна папка, а отказ другой ещё стоит, список папок читается из layout-а, и отказ папки, которой в Project-е больше нет, снимается. Layout не прочитан: ничего не снимается.
3. **Строка идёт за ответами gh**. Flight recorder сообщает об ответе, только когда была хотя бы одна ветка. Тот же отказ считается повтором, только пока строка `fail`. После `ok` и `warn` прежние отказы забыты, после `unknown` остаются.

Дополнение к пункту 3: `PrTracker` между запусками gh отдаёт прежнюю ошибку каждому чтению badges. Без отметки времени она снова красила бы строку сразу после «Check again». Поэтому `PrRead` получил поле `failedAt` (`src/main/github/prs.ts`, вне списка файлов ticket-а).

### После review (head `a27e8080b`)

- **Строка мигала у Project-а из нескольких репозиториев.** Badges читают и общую папку Project-а, которой нет в `layout.repos`. Её отказ снимался ответом репозитория, а следующее чтение приносило ту же ошибку с тем же `failedAt` как новую. Теперь время последнего сообщённого запуска gh хранится отдельно от отказа (`reportedAt`), и один запуск сообщается один раз.
- **Send и Submit review без `github.account`** не трогают строку, которая уже `warn` по этой причине.
- Добавлены test-ы на папки из layout-а, на непрочитанный layout, на `git+ssh://` и `ssh+git://`; условие про текст при том же времени убрано.
- Осталось: пока sign-in потерян, а у репозитория ещё показан прежний ответ gh (до минуты), этот ответ снимает отказ общей папки. Строка один раз станет `ok` и вернётся в `fail` со следующим запуском gh.

### Кто зовёт `failed`, `signInFailed` и `answered`

- PR badges: по папке, исправлено здесь.
- PR inbox, gate queue, Flight recorder, Ticket path, проба review offer, Submit review и Send: всегда корень Project-а, отказ и ответ попадают в один ключ, строка не застревает.
- Папка есть в Project-е, но её больше никто не читает: строку проверяет Health check при фокусе окна (старше пяти минут) или по «Check again», как и раньше.

## Где в коде

- `src/main/github/accounts.ts`, `src/main/github/inbox.ts`, `src/main/github/github-health.ts`, `src/main/ipc/checks.ts`, `src/main/schedules/reach.ts`, `src/main/flight-recorder/github.ts`
