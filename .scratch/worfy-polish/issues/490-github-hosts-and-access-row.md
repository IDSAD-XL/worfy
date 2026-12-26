# 490 — GitHub: origin через SSH alias и строка GitHub access у Project-а из нескольких репозиториев

Type: task
Status: claimed 2026-12-26T14:28Z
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
- [ ] Test-ы Add project, PR inbox, PR badges и Health check зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/github/accounts.ts`, `src/main/github/inbox.ts`, `src/main/github/github-health.ts`, `src/main/ipc/checks.ts`, `src/main/schedules/reach.ts`, `src/main/flight-recorder/github.ts`
