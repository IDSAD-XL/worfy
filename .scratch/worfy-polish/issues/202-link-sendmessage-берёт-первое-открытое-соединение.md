# 202 — Link: сообщение уходит в первое открытое соединение, в том числе полумёртвое

Type: bug
Status: claimed 2026-12-04T12:44Z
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
- [ ] Если правка есть: смена доступа доходит без переподключения; revoke и stop ведут себя как раньше. Test-ы.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
