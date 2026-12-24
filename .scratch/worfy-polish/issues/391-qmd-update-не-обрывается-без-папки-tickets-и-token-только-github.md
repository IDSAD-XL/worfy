# 391 — `qmd update` не обрывается из-за Project-а без папки ticket-ов, token аккаунта уходит только на github.com

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
Branch: worfy-polish/391
Blocked by: 386
Source: review 386 (2026-12-24), код qmd 2.8.3 прочитан Orchestrator-ом

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Один Project без папки ticket-ов останавливает индекс всех.** `harness/bin/qmd-collections` записывает коллекцию `<project>-tickets` с `update:`
   и тогда, когда в репозитории нет `.scratch/` (или другой `tickets.root`). qmd запускает строку `update:` в папке коллекции
   (`cwd: col.pwd`); папки нет — запуск `bash` кончается ошибкой, qmd печатает «Update command failed» и делает `process.exit(1)`. Коллекции,
   записанные ниже, не обновляются, и так при каждом `qmd update`. То же, если папка исчезла позже (ticket-ы удалены из main).
2. **Token аккаунта уходит на любой host.** `qmd-collections`, `qmd-sync-main` и `qmd-refresh` дают git credential helper с token-ом
   `github.account` без указания адреса. У Project-а с origin на GitLab или своём сервере token GitHub получает чужой host.

## Что делаем

- **1.** `qmd update` доходит до конца при коллекции, папки которой нет, и подключение такого Project-а кончается успехом. Ticket-ы, которые появились в репозитории
  позже, попадают в индекс без действий человека. Уже записанные `index.yml` с такой коллекцией тоже чинятся (как чинятся старые пути `update:`).
  Настоящий qmd не меняем. Сначала проверь по коду qmd 2.8.3, что делает `reindexCollection` с папкой, которой нет.
- **2.** Helper с token-ом действует только для `https://github.com` (git умеет это сам: `credential.https://github.com.helper`). Для других адресов git
  берёт обычные credentials человека. Сброс `credential.helper=` не отключает их. Одно место на все три script-а.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления: stand-in qmd в test-е обрывается без папки так же, как настоящий; origin не на GitHub token не получает, origin на GitHub получает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-qmd-copy.test.ts test/unit/no-github-git.test.ts --repeats 9` exit 0 · mac - · 4002ce2a5bb7ea9b8f1e48f2559356980b39d71a
- [x] Прежние test-ы qmd и `project-connect` зелёные, mutant-ы красные. Страница фичи и README говорят то же, что код.
  - evidence: test-run pass · `bash harness/bin/tests/qmd-collections.test.sh`, `qmd.test.sh`, `project-connect.test.sh` exit 0 · mac - · 4002ce2a5bb7ea9b8f1e48f2559356980b39d71a
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3399 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `harness/bin/qmd-collections`
- `harness/bin/qmd-sync-main`
- `harness/bin/qmd-refresh`
- `harness/lib/qmd-common.cjs`
- `test/contract/harness-qmd-copy.test.ts`

## Итог

- **`qmd update` доходит до конца.** Код qmd 2.8.3 прочитан: `reindexCollection` на папке, которой нет, находит 0 файлов и не падает. Обрывает запуск
  строки `update:` в этой папке. Поэтому нужная папка создаётся в git-копии пустой (`keepFolders` в `harness/lib/qmd-copy.cjs`). git пустую папку не видит, а
  Ticket-ы, которые появились в main позже, checkout кладёт в неё, и следующий `qmd update` их читает.
- **Когда создаётся:** после каждого `qmd-sync-main` (и после неудачного: checkout убирает папку, из которой ушёл последний файл), в `qmd-collections` и перед
  каждым `qmd update`, который запускает Harness (`qmd-mcp`, `qmd-refresh`). Каждый раз — для всех подключённых Project-ов: папка, которой нет у одного, останавливает всех.
- **Уже записанные `index.yml`** чинятся сами при следующем запуске `qmd-mcp` или обновлении `qmd-refresh`. Строка `update:` остаётся как была:
  у Project-а без ADR, CONTEXT и lessons коллекция Ticket-ов — единственная, которая обновляет копию.
- **Token `github.account` — только для `https://github.com`** (`gitAuth` в `harness/lib/qmd-common.cjs`, одно место на три script-а). Для GitLab, GitHub Enterprise,
  своего сервера и `http://` git берёт обычные credentials человека; раньше их отключал общий сброс `credential.helper=`. `gh` получает `--hostname github.com`: иначе host меняет `GH_HOST`.
- **В фоне пароль никто не спрашивает:** `qmd-refresh` и обновление, которое запускают он и `qmd-mcp`, идут с `GIT_TERMINAL_PROMPT=0`, пустым `GIT_ASKPASS` и
  `GCM_INTERACTIVE=never`. `qmd-collections`, который запускает человек, спрашивает, как git.
- **Из review 386:** отказ новому Project-у называет папку копии. Есть test-ы на причину без имени и пароля у неудачного fetch и у первого clone.

Что стоит знать:

- **Project, удалённый с `--no-qmd`:** его коллекции остаются в `index.yml`, а Profile-а уже нет, поэтому папка его коллекции не создаётся и по-прежнему
  останавливает `qmd update`. Это отдельный ticket.
- Папка создаётся только внутри копии, которая есть (ссылка из репозитория наружу не считается), и только для строки с `qmd-sync-main`. Копию удалили целиком — `qmd update` обрывается, как раньше: пустая папка
  на её месте помешала бы новому clone.
- Файл или битая ссылка на месте папки Ticket-ов всё ещё обрывает `qmd update` (комментарий `shortcut:` в коде). `index.yml` со строками, которых qmd не пишет, не чинится.
- `qmd update`, набранный руками, чинит папку, если выше неё в `index.yml` есть коллекция с `qmd-sync-main`; иначе её чинит следующий запуск script-а Harness.

Mutant-ы: 22 в первой версии и 21 после review, все красные; для одного (причина неудачного fetch без имени и пароля) test пришлось исправить. gate fast не запускался: полный run делает CI. Windows,
настоящий qmd, настоящие GitHub и GitLab здесь не проверялись: поведение qmd взято из его установленного кода.
