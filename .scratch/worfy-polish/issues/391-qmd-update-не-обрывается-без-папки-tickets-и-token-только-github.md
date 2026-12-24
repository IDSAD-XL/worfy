# 391 — `qmd update` не обрывается из-за Project-а без папки ticket-ов, token аккаунта уходит только на github.com

Type: task
Status: claimed 2026-12-24T17:08Z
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

- [ ] Test-ы на оба пункта, красные без исправления: stand-in qmd в test-е обрывается без папки так же, как настоящий; origin не на GitHub token не получает, origin на GitHub получает.
- [ ] Прежние test-ы qmd и `project-connect` зелёные, mutant-ы красные. Страница фичи и README говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/bin/qmd-collections`
- `harness/bin/qmd-sync-main`
- `harness/bin/qmd-refresh`
- `harness/lib/qmd-common.cjs`
- `test/contract/harness-qmd-copy.test.ts`
