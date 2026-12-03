# 10: Linked machine — Schedules только для чтения и Pause при Full access

Type: task
Status: done 2026-12-03T01:03Z
PR: #2551
Branch: worfy-schedules/10
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решения по реализации» («Linked machine»); решения владельца Q4, Q17
grilling-а и Q3 spec-а; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Уровни доступа Linked machine — Off, Read only, Full access (ADR-0066); канал `write` при Read only отвечает отказом в
  `LinkIpcAdapter.call` (`src/main/link/ipc-adapter.ts`).
- Q17: Linked machine видит Schedules только для чтения и ставит на паузу. Q3 spec-а: Pause — только при Full access;
  ADR-0066 не меняется.

## Что строить

- Окно Linked machine показывает вид Schedules той Machine: без New schedule, Edit, Run now, Resume, Delete и Remove
  worktree. Pause — только при Full access; при Read only кнопки нет.
- Пауза с Linked machine пишет причину «Paused from <Machine>»; Resume — только на своей Machine.
- Каналы — из Ticket-а 03 (`schedules.list`, `schedules.history` — `read`; `schedules.pause` — `write`).

## Где в коде

- `src/renderer/schedules/ScheduleCard.tsx`, `src/renderer/schedules/SchedulesView.tsx`
- `src/main/link/ipc-adapter.ts` (только чтение)
- `test/e2e/schedules-linked.spec.ts` (новый), строка в `scripts/e2e-specs.table.json`

## Test-ы

- E2E: Linked machine видит список без кнопок правки; Pause при Full access ставит паузу с причиной; при Read only кнопки
  Pause нет, а вызов канала получает отказ ADR-0066.
- Сначала падающий test.

## Готово, когда

- [ ] Linked machine видит Schedules без правки; при Full access ставит паузу, при Read only только смотрит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx test/unit/schedule-store.test.ts test/contract/schedules-linked.test.ts` exit 0 · mac - · 1bc7d7f11c50f89d5d251ad80a564d231b9c3f09
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx test/contract/schedules-linked.test.ts` exit 0 · mac - · f529e261830338d98560a1d50904f5a416ad159b
  - evidence: review pass · PR #2551 · - - · 7831b542716724ee43dc2921274c09bba9f8c9b6
- [ ] `schedules-linked.spec.ts` зелёный.
  - evidence: review pass · PR #2551 · - - · 7831b542716724ee43dc2921274c09bba9f8c9b6
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47003595088/job/143913431893 · ci - · 7831b542716724ee43dc2921274c09bba9f8c9b6

## Итог

Каналы, отказ при Read only и причина паузы были готовы в Ticket-е 03, а скрытые кнопки — в Ticket-е 07. Здесь — Pause
только при известном Full access (`src/renderer/schedules/ScheduleCard.tsx`), строка о Machine
(`src/renderer/schedules/SchedulesView.tsx`) и test-ы: `test/contract/schedules-linked.test.ts` (две worfy на link bench,
модуль `schedules` приложения целиком), `test/e2e/schedules-linked.spec.ts` (две собранные worfy; запускает CI, здесь не
запускался), `test/unit/schedules-view.test.tsx`. `src/main/link/` не правился.

Решено по ходу, где Ticket молчит:

- **Pause ждёт ответа об уровне.** До него кнопка раньше была видна и при Read only: после загрузки окна и после смены
  уровня, которая окно загружает заново. Теперь нужно `sharing: yes` без `readOnly`; «ещё не сказала», Off и Machine не из
  списка — без кнопки. Оговорка: `sharing: yes` ставит и любой успешный ответ той Machine (`remote-calls.ts`, `call`), пока
  уровень ещё неизвестен; тогда кнопка может быть видна и при Read only, а паузу держит отказ main той Machine.
- **Focus после Pause** в окне Linked machine переходит на карточку: кнопки Resume там нет, а прежняя исчезла.
- **Строка о месте run-ов** в окне Linked machine называет ту Machine: «Schedules run only on <Machine> while worfy is open
  there and that machine is awake.»; без имени — «the Linked machine». Тексты этого окна Code story Ticket-а 07 оставила
  здесь. «Paused by you» не менялось.
- **Имя в «Paused from <Machine>»** берёт Machine Schedule-а по id соединения из своего списка Linked machines, как
  Settings → Machines и остальные функции; из вызова не берётся ничего, кроме id Schedule-а. Своего имени, которое
  пользователь дал бы чужой Machine, в worfy нет: в списке лежит имя, которым та Machine назвалась (`hello`); обработчик
  режет его до одной строки и 100 символов. Вызов паузы не пишет в log ничего.
- **Строки в `scripts/e2e-specs.table.json`:** новый spec — в правиле link, и новое правило для трёх файлов вида. Без него
  любая их правка запускала все spec-и.

Вторая Pause первой причины не меняет — правило Ticket-а 03. Правила ADR-0118 не понадобились.
