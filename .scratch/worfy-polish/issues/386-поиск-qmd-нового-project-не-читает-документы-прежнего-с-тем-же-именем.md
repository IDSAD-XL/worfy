# 386 — Поиск qmd нового Project не читает документы прежнего Project с тем же именем

Type: task
Status: done 2026-12-24T15:52Z
PR: #3405
Branch: worfy-polish/386
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красным test-ом (scan First run и qmd, блок C)

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Человек удаляет Project `site` (Full mode) и подключает другой репозиторий тоже как `site`.
2. `harness/bin/qmd-collections` видит, что копия `~/.cache/qmd/<имя>-<ветка>` уже есть (проверяет только наличие `.git`), и берёт её как есть.
3. Копия смотрит на прежний репозиторий. Агенты получают из поиска чужие ADR и Tickets, `qmd-sync-main` сообщает об успехе. Само не проходит.

`project-connect --remove` копию не удаляет и о ней не говорит.

## Что делаем

- `qmd-collections` и `qmd-sync-main` сверяют origin копии с origin репозитория Project-а. Это другой репозиторий — своя копия (путь по умолчанию в `~/.cache/qmd`)
  клонируется заново рядом и ставится на место прежней только после удачного clone; неудача оставляет понятную ошибку, а не чужие документы.
- Один и тот же репозиторий, записанный по-разному (https и ssh, с `.git` и без, с именем пользователя в URL), — не другой.
- Копия, путь к которой назвал человек (`qmd.mirror.path`), никогда не удаляется и не перезаписывается: отказ с именем папки и обоими origin.
- URL в сообщениях — без имени пользователя и token.
- Удаление Project-а называет оставшуюся копию в своём ответе, рядом с остальным оставленным. Саму копию не удаляет.

## Готово, когда

- [x] Test: после удаления и подключения другого репозитория под тем же именем поиск читает новый; красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-qmd-copy.test.ts --repeats 9` exit 0 · mac - · c98af5e45be3ba55bd32ac9fe4c5a6c3981df93e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-qmd-copy.test.ts --repeats 9` exit 0 · mac - · 434fad441543034b26616994d0268a628847a0ae
- [x] Test-ы: одинаковый репозиторий в другой записи не клонируется заново; `qmd.mirror.path` с чужим origin — отказ, папка цела; неудачный clone.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-qmd-copy.test.ts --repeats 9` exit 0 · mac - · c98af5e45be3ba55bd32ac9fe4c5a6c3981df93e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-qmd-copy.test.ts --repeats 9` exit 0 · mac - · 434fad441543034b26616994d0268a628847a0ae
- [x] Прежние test-ы qmd и `project-connect` зелёные, mutant-ы красные. Страница фичи говорит то же, что код.
  - evidence: test-run pass · `bash harness/bin/tests/qmd-collections.test.sh`, `qmd.test.sh`, `project-connect.test.sh` exit 0 · mac - · c98af5e45be3ba55bd32ac9fe4c5a6c3981df93e
  - evidence: test-run pass · `bash harness/bin/tests/qmd-collections.test.sh`, `qmd.test.sh`, `project-connect.test.sh` exit 0 · mac - · 434fad441543034b26616994d0268a628847a0ae
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3389 · - - · d3d19bd3c013f7d812de8560566f6d4815e43fce

## Где в коде

- `harness/bin/qmd-collections`, `harness/bin/qmd-sync-main`
- `harness/bin/project-connect`

## Итог

- **Своя копия у каждого репозитория.** `qmd-collections` и `qmd-sync-main` сверяют origin копии с origin репозиториев Project-а (`harness/lib/qmd-copy.cjs`).
  Другой репозиторий клонируется рядом с копией под замком обновления индекса (`refresh.lock`) и встаёт на её место. После замены `qmd-collections` запускает
  `qmd update`, даже если коллекции уже были в `index.yml`: иначе поиск отвечал бы из прежнего индекса.
- **Прежняя копия не удаляется никогда** (решение Orchestrator-а, раунд 1): она переименовывается в `<copy>.before-<UTC>`, сообщение называет обе папки, удаляет
  её человек. Не удался второй rename — прежняя папка возвращается на место. Процесс убит между двумя rename — следующий запуск клонирует заново.
- **Один репозиторий в разной записи** — не другой: https и ssh, `.git`, `/` в конце, имя и пароль в URL, буквы разного регистра, порт по умолчанию, ssh через
  порт 443 у GitHub, GitLab и Bitbucket, имя хоста из `~/.ssh/config` (настоящий хост называет `ssh -G`, он никуда не соединяется). Project над несколькими
  репозиториями: подходит копия любого из них.
- **Отказ, папка цела, в сообщении папка и оба origin без имени и token:** путь назван человеком в `qmd.mirror.path`; папку читает другой Project или
  чужая коллекция; кто её читает, узнать нельзя (Profile другого Project-а не читается, строка `index.yml` непонятна); clone не удался.
  `qmd-collections` кончается с кодом 1 и ничего не пишет в `index.yml`, `qmd-sync-main` оставляет причину в `sync-failed-<project>`.
- **Origin хотя бы одного репозитория Project-а неизвестен:** копия не меняется. Подключённый Project работает с ней дальше, новый получает отказ
  «has no origin to clone the copy from».
- **Удаление Project-а** называет оставшуюся копию в `leftover`, и уведомление worfy показывает её без правки приложения. Копию, которую читает другой
  Project или про которую этого нельзя узнать, не называет: worfy советует удалить названное руками.

Что стоит знать:

- Замок держит тот, кто запустил `qmd update`; строка `update:` узнаёт об этом по переменной `QMD_LOCK_HOLDER` с pid из замка. Обновление, начатое прежней версией
  Harness, её не ставит: замена тогда откладывается, причина — в `sync-failed-<project>`.
- Windows не переименует папку, в которой работает процесс, а qmd запускает `update:` внутри копии. Там `qmd-sync-main` во время `qmd update` копию не меняет
  и называет команду: `qmd-collections <project>`. Подключение Project-а это не задевает: оно зовёт `qmd-collections`.
- Отказ в `qmd-sync-main` не убирает из индекса то, что уже прочитано: коллекции, которые читали эту копию раньше, отвечают из неё, пока причина не снята.
- Папку `<copy>.before-…` называет только сообщение script-а; `project-connect --remove` её не перечисляет.

Раунд 1 (verdict 3389-r1): пять med закрыты, из low — непонятая строка `index.yml`, чтение index внутри `try`, брошенный замок (сообщение называет
`qmd-collections <project>` вместо повтора), query адреса в сообщениях. Не делалось по решению Orchestrator-а: разные пользователи одного ssh-сервера и
`<project>-tickets` без `.scratch`.

35 mutant-ов нынешнего кода, все красные; для одного (путь на двух строках в `index.yml`) добавлен test. gate fast не запускался: полный run делает CI. Windows, настоящий qmd, настоящий GitHub и настоящий `~/.ssh/config` здесь не проверялись.
