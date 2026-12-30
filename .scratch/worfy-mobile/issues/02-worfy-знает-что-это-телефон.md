# 02: worfy знает, что связан телефон

Type: task
Status: open
Blocked by: None — can start immediately
Source: [spec.md](../spec.md), «Что добавить в worfy», пункты 1, 2, 3, 4 и 7; «Ticket-ы по порядку»

Кто: агент. Глубина review — `high` (связь двух Machine и права). Номера строк — в spec, места искать по словам.

## Что получает человек

В Settings → Machines стоит iPhone со своими словами. worfy не звонит ему каждые 30 секунд, не пишет «Could not ask <телефон>…» при старте Autopilot, не ждёт его после запуска и не предлагает его домом для Assistant-а. Телефон, связанный один раз, знает оба адреса компьютера: дома и через Tailscale.

## Что строить

1. Платформа `ios` в HELLO: отдельный список платформ связи. Список платформ проверки в Acceptance остаётся прежним. Платформа хранится в записи Linked machine и читается без связи; запись без неё — компьютер. Проба телефона сегодня шлёт порт 9: такой телефон с платформой `ios` тоже телефон.
2. Одна функция «связанные компьютеры» рядом с `linkedMachines()`. Каждый вызов `linkedMachines()` проверен, в «Итог» — таблица: место, компьютеры или все, почему. Телефону не звонят, его не спрашивают о Run-ах, не ждут при старте, не предлагают вторым домом Assistant-а, не ждут от него «что ждёт».
3. Связать телефон без порта можно. Обычный компьютер — как раньше.
4. Тексты про «оба компьютера» и «оба worfy» для телефона свои: место в spec, пункт 2. В Machines — «iPhone» и когда был на связи.
5. Список адресов компьютера (локальный, Tailscale) в `hello` — только телефону с платформой `ios`. В log адреса не пишутся.
6. Имя Session-а в Ask даёт main: сейчас заголовок такого Ask — id. Окно показывает то же имя, что раньше.
7. Папка `mobile/` не выглядит как новый Update: `src/main/update/check.ts:17`, рядом с `insights-server/`. То же в `scripts/ci-scope.mjs`, если код приложения запускал бы лишние job-ы.
8. ADR «Телефон как Linked machine» (следующий свободный номер, 0133): Machine бывает и телефоном, что он может и чего нет; что из ADR-0052, ADR-0054 и ADR-0070 остаётся в силе и что меняется. Таблица «страница или приложение» — из spec.

Телефон со старым worfy и компьютер со старым worfy продолжают работать: незнакомое поле не ломает HELLO.

## Чего здесь нет

Assistant на телефоне (07), push (09, 10), сон компьютера (13), само приложение.

## Где в коде

- `src/main/link/` (messages, service, connections, autopilot-runs, first-connection, health), `src/main/ipc/link.ts`, `src/shared/ipc/link.ts`
- `src/main/asks/sources.ts`, `src/main/assistant/home/move-app.ts`, `src/main/assistant/window/app.ts`, `src/main/autopilot/run.ts`
- `src/renderer/settings/MachinesSection.tsx`, `src/renderer/machines/LinkMachineDialog.tsx`
- `docs/features/link.md` и русская страница, `docs/adr/`

## Готово, когда

- [ ] Contract test на настоящем Link-е (`test/contract/link-bench.ts`): телефон связан, назвался `ios`, ушёл и вернулся; компьютер ему не звонил; адреса получил только он.
- [ ] Unit test-ы: Autopilot, старт worfy, выбор дома Assistant-а и «что ждёт» телефон не трогают, а компьютер — как раньше.
- [ ] Старая сторона с новой в обе стороны: HELLO без новых полей и с незнакомыми.
- [ ] Картинки Machines и окна связи с телефоном в обеих темах просмотрены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
