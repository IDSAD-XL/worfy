# 202 — Link: сообщение уходит в первое открытое соединение, в том числе полумёртвое

Type: bug
Status: done 2026-12-04T13:33Z
PR: #2587
Branch: worfy-polish/202
Blocked by: None — can start immediately
Source: решение владельца 2026-12-03 (Q10, «да»); найдено чтением при worfy-polish 190, не воспроизведено.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `sendMessage` в `src/main/link/service.ts` (около `:764`) берёт первое открытое соединение с Machine. Если оно уже не
  отвечает, но ещё не закрыто, сообщение (например смена доступа) может дойти до окна только после переподключения.

## Что строить

1. Сначала test, который это воспроизводит на двух соединениях одной Machine: старое открыто и не отвечает, новое живое.
2. Воспроизвёлся — сообщение уходит в живое соединение (например в последнее, или во все, если приём повторного
   безвреден; выбор и причина — в «Итог»).
3. Не воспроизвёлся — Ticket закрывается этим ответом: test, который показывает верное поведение, остаётся.

## Где в коде

- `src/main/link/service.ts`, `src/main/link/connection.ts`, `src/main/link/remote-calls.ts`
- `test/contract/link-connections.test.ts`, `test/contract/link-server.test.ts`, `test/contract/linked-ipc.test.ts`, `test/contract/link-by-name.test.ts`
- `.scratch/worfy-polish/issues/202-link-sendmessage-берёт-первое-открытое-соединение.md`
- `.scratch/worfy-polish/stories/202-link-sendmessage-берёт-первое-открытое-соединение.md`

## Готово, когда

- [ ] Test на два соединения: красный до правки, или зелёный с выводом «не воспроизводится» в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-server.test.ts -t "worfy-polish 202"` exit 0 (before the fix exit 1: nothing reached B) · mac - · 4a0fddb50918cdb352797cf412818840a00b6a7e
  - evidence: review pass · PR #2587 · - - · c329a1bfd02ef61cfbcd2486bfd4509147707c83
- [ ] Если правка есть: смена доступа доходит без переподключения; revoke и stop ведут себя как раньше. Test-ы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 35 link unit and contract test files (link-server, link-connections, linked-ipc, link-by-name, remote-calls and others) exit 0, 673 passed · mac - · 4a0fddb50918cdb352797cf412818840a00b6a7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-server.test.ts -t "worfy-polish 202"` exit 0 (review round 1: two live connections, the message arrives once; red against sending over every connection) and the 35 link test files exit 0, 674 passed · mac - · 546cdfe677d87367533e5e4876c3c97b2997e36e
  - evidence: review pass · PR #2587 · - - · c329a1bfd02ef61cfbcd2486bfd4509147707c83
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck` and the 35 link test files, exit 0 each; the whole pnpm test runs in CI · mac - · 4a0fddb50918cdb352797cf412818840a00b6a7e
  - evidence: test-run pass · `pnpm typecheck`, `pnpm lint` and the 35 link test files, exit 0 each (review round 1) · mac - · 546cdfe677d87367533e5e4876c3c97b2997e36e
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47340039026/job/145080950101 · ci - · c329a1bfd02ef61cfbcd2486bfd4509147707c83

## Итог

**Воспроизвелось.** Test `test/contract/link-server.test.ts:521`: у A два соединения с B — старое (голый WebSocket со
стороны B, который ничего не читает и не отвечает на ping) и новое живое. До правки смена уровня доступа на A
(`RemoteCalls.tellAccess` → `sendMessage`) до B не дошла: exit 1, `expected undefined to deeply equal { on: true, level: 'read' }`.

**Что сделано.** `sendMessage` (`src/main/link/service.ts:744`) берёт самое новое открытое соединение с Machine
(`newestConnection`, `src/main/link/service.ts:819`), а не первое. `accepts()` и значение по умолчанию у `announced()`
берут то же соединение: их комментарии обещают «то, которым воспользуется sendMessage». Страница
`docs/features/link.md` дополнена одной фразой; перевод — по общему правилу, не здесь.

**Решения, где тикет молчит:**
- Новое, а не все соединения сразу: приём повтора безвреден не для всех сообщений. Заметку (`notes.ts`) приёмник передал
  бы дальше по разу на каждое соединение. Новое соединение открылось позже старого и только что было живым, а второе
  соединение при открытом первом появляется, когда другая сторона уже потеряла старое и набрала заново
  (`connections.ts` не набирает поверх открытого).
- Вызовы (`call`, `connectionTo`) не тронуты: `RemoteCalls` держится за одно соединение до его закрытия и повторяет чтение
  по следующему; тикет говорит только о сообщениях.
- `src/main/link/connection.ts` и `src/main/link/remote-calls.ts` не менялись. `revoke` и `stop` по-прежнему закрывают все
  соединения Machine; test проверяет, что revoke при двух соединениях закрывает оба (старое — кодом 4003).
- Второй test (`test/contract/link-server.test.ts:555`): новое соединение уже закрывается — сообщение уходит в старое
  открытое.

Проверки (commit 4a0fddb50):
- красный test сначала: `node scripts/vitest-electron.mjs test/contract/link-server.test.ts -t "worfy-polish 202"` — exit 1,
  B не получил сообщения; после правки — exit 0.
- 35 файлов unit и contract test-ов Link (link-*, linked-*, remote-calls, acceptance-linked, modes-linked и др.) — exit 0,
  673 passed, 1 skipped. `pnpm typecheck` — exit 0; `pnpm lint` (с evidence-check --changed) — exit 0. gate fast не
  запускался (бриф): весь набор — CI.
- 5 мутантов, каждый красный: `sendMessage` по первому соединению; `accepts` по первому; `announced` по первому;
  `newestConnection` без проверки `isOpen` (выжил, добавлен второй test — теперь красный); первое открытое вместо последнего.
- Не проверено: две настоящие Machine и настоящий обрыв сети; `ci-ok` на head PR ждёт Orchestrator.

Review, раунд 1 (REJECTED, одно замечание `med`):
- Правило «только новое соединение, не все» не держал ни один test: мутант «`send` в каждое соединение» проходил все test-ы
  Link. Новый test (`test/contract/link-server.test.ts`, «two live connections to one Machine…»): у A два живых соединения
  с B, A шлёт `first`, потом `control`; когда `control` дошёл, `link.ping` идёт по второму (старому) соединению, и его ответ
  приходит уже после всего, что было отправлено туда раньше. `first` пришёл ровно один раз. Против мутанта — exit 1
  (`expected [ 'first', 'first' ] to deeply equal [ 'first' ]`), после правки — exit 0.
- Оставлено, как было, и названо: пока `hello` нового соединения не пришёл (один круг туда и обратно), `accepts()` отвечает
  «нет», и `notes.ts:121` пропускает заметку о Ticket, даже если старое соединение живое. Вариант «новое соединение, у
  которого уже есть `hello`, иначе просто новое» не взят: в это же окно `sendMessage` снова уходил бы в старое, может быть
  мёртвое соединение, то есть возвращал бы сам баг.
- Счёт соединений в test-ах — через одну функцию `connectionsOf` с приведением типа к закрытому полю: публичного списка
  соединений у сервиса нет, а метод только для test-ов расширил бы API сервиса.
