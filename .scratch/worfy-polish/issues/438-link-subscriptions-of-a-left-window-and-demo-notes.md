# 438 — Linked machine не следит за окном, которого уже нет, и не получает уведомлений Demo project

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
Blocked by: —
Source: глубокий review Masking и Link, 2026-12-25 (Opus, Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Окно показывает Project машины Mini, человек открывает свой Project. Страница загружается заново, cleanup не выполняется, и Mini до конца связи раз в 5 минут читает GitHub о Ticket-ах в работе и держит список Results. `src/main/ipc/linked.ts:132-141`: в `SUBSCRIBING` нет `ticketPath.open`, `results.get`, `runs.open`, `workTrack.watch`, `epic.watch` (у `workTrack` закрытие идёт только по `projectId`). Test, который сверяет список со всеми подписывающими каналами, чтобы новый канал не забыли.
2. Session из Demo project (`localOnly`) шлёт уведомление на Linked machine: в заголовке папка, в теле текст агента, а клик отклоняется. `src/main/notify.ts:394`, `:466-475`, `:1077`, `src/main/link/notes.ts:94-97`. `onboarding.md:436-437` обещает, что для Linked machine Demo project не существует. Проверка уже есть в `src/main/link/caller.ts:203`. Обычные Project-ы шлют, как сейчас.

`src/main/notify.ts` одновременно правит ticket 429 (список `seen` PR-ов): меняй там только отправку на link.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления. Прежние test-ы link и уведомлений зелёные, mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-shared-subscriptions.test.ts test/unit/link-notify.test.ts --repeats 9` exit 0 · mac - · 1aec4b68550fd95de6273953e1782c0fcdb42af4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3443 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `src/main/ipc/linked.ts`, `src/main/link/notes.ts`, `caller.ts`, `src/main/notify.ts`

## Итог

- **Пункт 1 подтвердился.** Test-ы поверх соединения двух link service на 127.0.0.1 показали для всех пяти каналов: окно загрузило другую страницу, а подписка на Linked machine осталась. Тот же пробел давал второй дефект: два окна на одном Project,
  одно закрыло Results (Run, Work track, Epic overview, путь Ticket-а) — и второе тоже переставало получать изменения.
- **Исправление.** Пять пар добавлены в `SUBSCRIBING` (`src/main/ipc/linked.ts`). Run и Epic названы двумя полями (`projectId` и `run`, `projectId` и `epic`), поэтому `key` может быть списком. Work track — только `projectId`: его закрытие
  период не называет.
- **Чтобы новый канал не забыли:** test сверяет список со всеми вызовами, открытыми для Linked machine, которые заканчивают подписку: их ответ — `{ closed }` или имя вида `close`, `unwatch…`, `unfollow…`, `unsubscribe…`. Подписку, у которой закрывающего
  вызова нет совсем, он не увидит.
- **Пункт 2 подтвердился**, и шире: на Linked machine уходили и уведомления о Ticket-ах Demo project. Review считал этот путь закрытым, но у репозитория без `origin` ключом служит id Project-а.
- **Исправление.** `src/main/notify.ts` перед отправкой на link спрашивает `localProjectIn` из `src/main/link/caller.ts`, ту же проверку, что стоит на событиях: по папке Session из registry, по её cwd, по корню Project-а и по id. На своей Machine
  уведомления показываются, как раньше. `notes.ts` и `caller.ts` править не пришлось.
- **После review:** `ticketPath.close` ждёт reader так же, как `ticketPath.open` (`src/main/ipc/ticket-path.ts`): раньше закрытие, пришедшее, пока reader ещё создаётся, обгоняло открытие, и опрос GitHub оставался. Test красный без исправления.
- **Страницы:** `link.md`, `notifications.md`, `onboarding.md`.

Что стоит знать:

- `asks.get`, `projectPulse.get` и `acceptance.get` тоже подписывают, но закрывающего вызова у них нет: подписка одна на Linked machine и живёт до конца связи. Здесь не менялось.
- Два окна с разными периодами Work track одного Project на Linked machine по-прежнему получают изменения только последнего открытого периода: там все окна этой Machine — один подписчик.

Проверено: без исправления красные 12 новых test-ов из 12 (подписки) и 5 из 5 (уведомления). `--repeats 9` на обоих файлах, 24 файла test-ов link и уведомлений, `pnpm typecheck`, eslint на изменённых файлах — exit 0. Из 10 mutant-ов 9 красные;
десятый (в закрытие уходит весь ввод открытия) ничего не меняет: схема закрытия отбрасывает лишнее поле. Не проверялись окно Electron, две настоящие машины и Windows. gate fast не запускался: полный run делает CI.
