# 05: Аккаунт Project-а — поле настроек, явная привязка, выбор в Add project, смена с подтверждением

Type: task
Status: claimed 2026-12-08T23:35Z
Branch: worfy-accounts/05
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решения владельца», 2, 5, 7, 14; «Решения советника без владельца», 8,
9; «Решения по реализации» («Модель и хранение», «Интерфейс»); «Решения по test-ам», Seam 4; истории 1, 2, 8–10, 13,
32; «Волны», Wave 2; критик, возражение 1; [заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md),
«Что учесть при нарезке» (открытый вопрос о согласии Schedule-ов)

Кто: агент. Глубина review — `medium`.

## Что происходит

- Настройки Project-а — `<папка данных Project-а>/settings.json` (`src/main/projects/settings.ts`). Рядом с аккаунтом
  встанет `defaultVendor` (`src/shared/projects/action-templates.ts:328`). `writeProjectSettings` сохраняет поля,
  которых старый клиент не прислал, — так же нужно с аккаунтом.
- Канал `projects.settings.set` — `project`/`write` (`src/shared/ipc/projects.ts:169-175`): Linked machine с Full
  access может его менять.
- Модель Vendor account — Ticket 03.

## Что строить

1. **Поле аккаунта Project-а** рядом с `defaultVendor`: id аккаунта на каждого Vendor-а. Нет поля — первый аккаунт.
   Когда появляется второй аккаунт Vendor-а, worfy записывает поле всем Project-ам этой Machine — явная привязка к
   первому (решение владельца 14).
2. **Add project**: с двумя аккаунтами Vendor-а и больше — выбор аккаунта на каждого такого Vendor-а, заранее ничего не
   выбрано. С одним аккаунтом выбора нет (решение владельца 5).
3. **Смена аккаунта в настройках Project-а** — с подтверждением, которое называет идущие Session-ы Project-а; идущие
   Session-ы останавливаются (решение владельца 7). При идущем Autopilot run — сначала предложить остановить run
   (решение советника 9).
4. **Linked machine** с Full access меняет аккаунт Project-а, выбирая из аккаунтов Machine Project-а (решение
   советника 8). Добавить, удалить аккаунт и войти — только на самой Machine.
5. **Schedule-ы не трогать.** Снимает ли смена аккаунта согласие (Accept) Schedule-ов Project-а — открытый вопрос
   владельцу: отпечаток согласия по ADR-0118, п. 3 — текст, Project, Vendor и модель, аккаунта в нём нет. До ответа
   владельца этот Ticket согласие Schedule-ов и его отпечаток не меняет.
6. ADR: Amendment не нужен. Читать ADR-0111, п. 8 (каналы `local`) и ADR-0066 (уровни Linked machine): смена аккаунта
   Project-а — канал с Full access, а добавить, удалить аккаунт и войти можно только на самой Machine.

## Где в коде

- `src/shared/projects/action-templates.ts` — схема настроек, поле рядом с `defaultVendor` (`:328`)
- `src/main/projects/settings.ts` — чтение и запись, сохранение поля от старого клиента
- `src/shared/ipc/projects.ts` — `projects.settings.set` (`:169-175`), если нужен свой канал смены
- `src/main/ipc/projects.ts` — остановка идущих Session-ов при смене
- `src/renderer/shell/ProjectSettings.tsx` — выбор и подтверждение смены
- `src/renderer/projects/add-project.ts` — выбор аккаунта в Add project
- `src/main/ipc/autopilot.ts` — проверка идущего Autopilot run (только чтение, если хватает канала)
- Read only: `src/main/schedules/` — согласие Schedule-ов не меняется
- `test/unit/` — вид настроек и Add project; `test/contract/` — запись поля и явная привязка
- `test/e2e/` — выбор в Add project и подтверждение смены

## Test-ы

- Contract: второй аккаунт Vendor-а записывает поле всем Project-ам Machine; старый клиент без поля его не стирает;
  смена останавливает идущие Session-ы Project-а; канал смены работает с Full access Linked machine и отказывает с
  Read only.
- Contract: смена аккаунта не меняет согласие Schedule-ов Project-а.
- e2e (Seam 4): выбор аккаунта в Add project, подтверждение смены называет идущие Session-ы.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test: явная привязка Project-ов к первому аккаунту при втором аккаунте; поле не теряется старым клиентом.
- [ ] Contract test: смена останавливает идущие Session-ы; Linked machine — только с Full access; согласие Schedule-ов не
      тронуто.
- [ ] e2e test: выбор в Add project и подтверждение смены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
