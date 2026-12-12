# 05: Аккаунт Project-а — поле настроек, явная привязка, выбор в Add project, смена с подтверждением

Type: task
Status: done 2026-12-09T05:27Z
PR: #2815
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts test/contract/projects.test.ts` exit 0 · mac - · d1e610e4a968c887db7c17cf75d3e91eec3c0fef
  - evidence: review pass · PR #2815 · - - · 1703c348c3618e93e73f509218a2859b62f287aa
- [ ] Contract test: смена останавливает идущие Session-ы; Linked machine — только с Full access; согласие Schedule-ов не
      тронуто.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts test/contract/projects.test.ts` exit 0 · mac - · d1e610e4a968c887db7c17cf75d3e91eec3c0fef
  - evidence: review pass · PR #2815 · - - · 1703c348c3618e93e73f509218a2859b62f287aa
- [ ] e2e test: выбор в Add project и подтверждение смены.
  - evidence: review pass · PR #2815 · - - · 1703c348c3618e93e73f509218a2859b62f287aa
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48228729700/job/148054260558 · ci - · 1703c348c3618e93e73f509218a2859b62f287aa

## Итог

- **Поле** `vendorAccounts` в настройках Project-а (`src/shared/projects/action-templates.ts`): id аккаунта на
  Vendor-а; Vendor без записи — первый аккаунт (`projectVendorAccount`). Vendor, которого эта версия не знает, при
  чтении отбрасывается, остальные остаются. Меняет поле только `writeProjectVendorAccounts`
  (`src/main/projects/settings.ts`): Save настроек и старый клиент его не стирают и не переписывают — как
  `integrations`.
- **Явная привязка** — `bindProjectsToFirstAccount` и `addMachineVendorAccount` в `src/main/projects/accounts.ts`:
  когда у Vendor-а становится второй аккаунт, всем Project-ам Machine без записи пишется первый аккаунт. Её вызывает
  канал Add account Ticket-а 04 (`vendors.addAccount`, `src/main/ipc/vendors.ts`) после добавления, и с New folder, и
  с Use existing folder. Привязка стоит после отката новой папки: если настройки Project-а не записались, папка
  аккаунта, который уже в списке, не удаляется. Без привязки поведение то же — нет поля, значит первый аккаунт.
- **Remove аккаунта** (Settings → Vendors, Ticket 04) называет Project-ы, чьи настройки указывают на этот аккаунт
  (`projectsUsingAccount`, через `readProjectVendorAccounts`), и удаляет только после «Remove anyway». Первый аккаунт
  удалить нельзя, поэтому Project без поля в этот список не попадает.
- **Add project** — шаг аккаунта (`AddProjectAccounts`, `src/renderer/projects/ProjectAccount.tsx`; какие Vendor-ы
  спрашивать — `accountsToChoose` в `add-project.ts`): только Vendor-ы с двумя аккаунтами и больше на Machine
  Project-а, заранее ничего не выбрано. Выбор уходит в `projects.add`, `projects.connect.inspect` и
  `projects.connect.write` (поле `vendorAccounts`); main добавляет Project без активации, пишет аккаунт в настройки
  нового Project-а и только потом делает его активным — Orchestrator стартует уже на нём. Project, который уже в
  списке, свой аккаунт сохраняет. Сам поток живёт в `src/renderer/shell/sidebar/ProjectsSection.tsx` и
  `ConnectProject.tsx` — их нет в «Где в коде», правка вне следа.
- **Смена** — `ProjectAccounts.change` и каналы `projects.accounts.choices` (`project`/`read`, только метки) и
  `projects.accounts.set` (`project`/`write`) в `src/main/ipc/project-accounts.ts`: при идущем Autopilot run —
  ответ `autopilot` и кнопка «Stop run»; при идущих Session-ах Project-а на этом Vendor-е (и Session-ах неизвестного
  Vendor-а) — ответ `confirm` с их именами («Orchestrator», «Claude Code Session 1f2e3d4c»); Session-ы
  останавливаются только вызовом, чей `stop` называет каждую, затем пишется аккаунт. Session, начатая после
  подтверждения, попадает в новое подтверждение. Поле в Project settings — `ProjectAccountField`, смена уходит в main
  сразу, не с Save. Linked machine с Full access меняет аккаунт, с Read only — получает отказ (test через link
  adapter).
- **Schedule-ы не тронуты.** Снимает ли смена аккаунта согласие (Accept) Schedule-ов Project-а — открытый вопрос
  владельцу (ADR-0118, п. 3: в отпечатке согласия нет аккаунта). До ответа смена пишет только `settings.json`
  Project-а; contract test проверяет, что `schedules.json` и состояние Schedule-а не меняются.
- e2e `test/e2e/project-accounts.spec.ts` написан, локально не запускался (бриф запрещает локальный e2e) — его
  прогонит CI. Пока кнопки Add account нет (Ticket 08), человек второй аккаунт завести не может, и ничего нового в
  интерфейсе не видит.
- В CI на f78425009 e2e падал на выборе «Personal»: открытый список поля закрывался через ~100 мс после открытия
  (`element is not stable`, затем `detached`). По trace это не повторное создание поля: id кнопки тот же, список закрыт
  (`aria-expanded="false"`), а диалог Project settings — сам контейнер прокрутки (`scrollTop` 401). Список Select-а
  закрывается при прокрутке контейнера, где стоит кнопка (`src/renderer/theme/Select.tsx`), а остальные секции
  диалога отвечают после того, как поле уже показано, и меняют его высоту. Unit test
  `test/unit/project-settings-account.test.tsx` закрепляет, что поле спрашивает аккаунты один раз, а открытый список
  переживает поздние ответы и перерисовки окна. Мутант с повторным запросом при каждой перерисовке его роняет. e2e
  теперь открывает список, когда высота диалога перестала меняться, а поле уже в видимой области. Закрытие при
  прокрутке — общее поведение Select-а, его этот Ticket не меняет.
