# 09: Assistant — карточка Schedule и карточка «было → станет» в чате

Type: task
Status: done 2026-12-06T05:17Z
PR: #2705
Branch: worfy-schedules/09
Blocked by: 05, 08
Source: [spec.md](../spec.md), «Ticket-ы», 09; «Решения по реализации» («Assistant»); «Набросок функции», шаги 1, 2, 7;
решения владельца Q3, Q7, Q9 grilling-а; «Волны», Wave 7

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Assistant предлагает Session через Proposal с Prepare (`proposal_create`, `src/shared/assistant/app-tools.ts`); карточка
  «было → станет» есть для настроек (`src/shared/assistant/settings-change.ts`).
- Q9: удаление только кнопкой; у Assistant-а нет tool-а, который удаляет. Граница 3 ADR-0114 с Amendment-ом Ticket-а 01.

## Что строить

- Tools `worfy-app`: `schedules_list` (чтение: поля, состояние, ближайшие даты, последние исходы); `schedule_propose` —
  карточка нового Schedule; `schedule_change_propose` — карточка «было → станет», в том числе Pause, Resume и Delete как
  предложенная правка. Tool-а, который пишет сам, нет.
- Поля правила Assistant заполняет; main проверяет их (Ticket 02) и сам считает три даты для карточки.
- Карточка Schedule в чате: те же поля, что редактор, с правкой в карточке; Accept, Edit… (редактор Ticket-а 08 с
  полями карточки), Dismiss. Правка четырёх полей на карточке «было → станет» — строка «Changing the model needs a new
  Accept» (или поле, которое меняется).
- Delete на карточке удаления — щелчок пользователя с тем же подтверждением, что в виде Schedules.

## Где в коде

- `src/shared/assistant/app-tools.ts`, `src/main/mcp/app-server.ts`
- `src/renderer/assistant/` — карточки (имена файлов — предложение)
- `test/unit/assistant-schedule-tools.test.ts`, `test/e2e/schedules-assistant.spec.ts` (новые)
- `scripts/e2e-specs.table.json` — строка нового spec-а в правиле Schedules view и строки для
  `src/renderer/assistant/ScheduleProposalCard.tsx` и `src/renderer/schedules/schedule-form.ts`

## Test-ы

- Unit: в списке tools нет пишущего tool-а Schedule-ов; форма обеих карточек; даты в карточке — от main.
- E2E: fake Assistant предлагает карточку → Accept → Schedule в виде Schedules; карточка смены модели → Needs Accept
  до Accept.
- Без модели: fake Session Assistant-а. Сначала падающий test.

## Готово, когда

- [ ] Assistant предлагает новый Schedule и правку карточками; применяет их только щелчок пользователя.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts test/unit/assistant-schedule-card.test.tsx test/unit/schedule-editor.test.tsx test/contract/worfy-app-tools.test.ts` exit 0 · mac - · 04c6eeb476bdf72605d62e8b67ec06443050634f
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts test/unit/assistant-schedule-card.test.tsx test/unit/schedule-editor.test.tsx test/contract/worfy-app-tools.test.ts exit 0, 105 tests · mac - · f1bd925e04bae6add338c5cbc86c5148a4334ed6
  - evidence: review pass · PR #2705 · - - · 8271e2f66fa545df5a21a482af29153a19b744c5
- [ ] `assistant-schedule-tools.test.ts` и `schedules-assistant.spec.ts` зелёные.
  - evidence: review pass · PR #2705 · - - · 8271e2f66fa545df5a21a482af29153a19b744c5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47572660220/job/145844025103 · ci - · 8271e2f66fa545df5a21a482af29153a19b744c5

## Итог

Tools `worfy-app` (`src/shared/assistant/app-tools.ts`, `src/main/mcp/app-server.ts`): `schedules_list` читает Schedules
этой Machine — поля, prompt как outside text, правило словами, Limits, состояние и причину паузы, три ближайшие даты (только
у Active, от `max(handledUntil, now)`, как `nextOf` store) и исходы пяти новейших run-ов; `schedule_propose` — карточка
нового Schedule; `schedule_change_propose` — карточка «было → станет» с `edit`, `pause`, `resume` или `delete`. main
проверяет поля: Project этой Machine, правило целиком (`parseRule`; отказ с текстом правила), дата после now есть, правка
что-то меняет, Pause не у Schedule на паузе, Resume не у активного. Даты в ответе считает main по своим часам и называет по
часам правила с его поясом (`2026-11-30T07:30 Europe/Berlin`); ключи, которых
нет в схеме, отбрасываются. Store tools получают только через `AppSchedules` (`list`, `stateOf`, `history`) — обёртку из
трёх читающих функций: пишущий метод store до tool-а не доходит. Ни один tool Schedule не создаёт, не меняет и не удаляет.

Proposal несёт поле `schedule` (`src/shared/assistant/schedule-proposal.ts`: `{kind:'new', fields}` или `{kind:'change',
scheduleId, action, fields?}`); вид окна передаёт его как есть. Карточки (`src/renderer/assistant/ScheduleProposalCard.tsx`)
стоят в Chat после разговора и среди Proposals во Waits:

- новая — поля редактора (`ScheduleFormFields`), правка прямо в карточке, «Next runs:» от `schedules.nextRuns`, строка
  «Runs only on this machine while worfy is open and the machine is awake.»; Accept — `schedules.create` с `from: {kind:
  'chat', proposalId}`, Edit… — редактор вида Schedules с полями карточки (`editScheduleDraft`, Accept там тоже
  `from: chat`), Dismiss;
- «было → станет» — строки изменённых полей или состояния, строка «Changing the model needs a new Accept» (называет поля
  из четырёх, которые меняются), при смене правила — «Next runs:» нового правила от `schedules.nextRuns`; Accept —
  `schedules.accept` всех полей при смене одного из четырёх, иначе `schedules.update` изменённых. У Schedule в Needs Accept
  карточка пишет «This schedule needs Review and Accept in the Schedules view: Accept here only saves this change.», и
  Accept — всегда `schedules.update` изменённых: Schedule остаётся Needs Accept до Review and Accept; Pause/Resume — `schedules.pause`/`schedules.resume`; у удаления — Delete с тем же
  вопросом, что в виде Schedules (`DeleteDialog`, теперь экспортирован). После щелчка Proposal удаляется.

Вне «Где в коде» правились:

- `src/shared/assistant/proposals.ts`, `src/main/assistant/proposals/book.ts`, `src/shared/assistant/window.ts`,
  `src/main/assistant/window/view.ts` — поле `schedule` у Proposal и в виде окна;
- `src/renderer/schedules/ScheduleEditor.tsx` — поля вынесены в `ScheduleFormFields`, состояние формы — в новый
  `src/renderer/schedules/schedule-form.ts` (`useScheduleForm`, `useScheduleDraft`; react-refresh не даёт держать хук в
  файле компонента); редактор принимает `draft`; `src/renderer/schedules/ScheduleCard.tsx` — `DeleteDialog` экспортирован
  с `onDeleted`;
- `src/renderer/assistant/AssistantPanel.tsx`, `assistant.css` — карточки в Chat и Waits;
- `src/main/mcp/agent-instructions-app.md` — правило: Schedules только карточками, даты называет worfy;
- `test/contract/worfy-app-tools.test.ts` — три новых имени в списке tools;
- `docs/features/assistant.md` — «Cards of Schedules», tools, таблица и test-ы. Русский перевод не правился (ADR-0088).

Решено по ходу, где Ticket молчит:

- **Карточка от fake Assistant-а в e2e** — Proposal, записанный в `<data>/assistant/memory.json` до старта (как карточка
  настроек в `assistant.spec.ts`): fake agent tools `worfy-app` не вызывает.
- **«Needs Accept до Accept» в e2e** — карточка показывает строку новой Accept, а Schedule до Accept остаётся Active со
  старой моделью и прежним отпечатком (spec, «Набросок функции», шаг 7: «До Accept Schedule идёт по-старому»); после Accept —
  новая модель, новый отпечаток, `from: chat`.
- **После щелчка Proposal удаляется** (Dismiss), а не помечается: Schedule виден в виде Schedules, согласие хранит id Proposal.
- **Новая карточка редактируется целиком**, карточка «было → станет» — нет: её правит Assistant новой карточкой.
- **Prompt в ответах tools** — outside text (его писал человек или Assistant); секреты из prompt-а убираются до хранения,
  как у Prepare.
- **Строка `scripts/e2e-specs.table.json` — во втором раунде**: в первом guard отказал («verification path, the trail of
  worfy-schedules 09 does not name it»): путь стоял в «Где в коде» уже на main, но на строке-продолжении, которую guard не
  читает. Docs PR #2706 поставил его отдельным пунктом.

Второй раунд (review REJECTED):

- Карточка «было → станет» у Schedule в Needs Accept давала согласие на prompt и модель, которых не показывала: Accept
  вызывал `schedules.accept` всех полей. Теперь Accept там — `schedules.update` изменённых полей, строка «Changing the
  model needs a new Accept» не показывается, карточка отсылает к Review and Accept в виде Schedules. Test-ы этого случая
  (смена имени, смена модели) сначала падали.
- `schedule_change_propose` с `projectId` другой Machine — test на отказ.
- Даты tools — по часам правила с его поясом, а не UTC ISO; карточка смены правила показывает три даты нового правила.
- После merge docs PR #2706 правило Schedules view в `scripts/e2e-specs.table.json` получило
  `test/e2e/schedules-assistant.spec.ts` и пути `src/renderer/assistant/ScheduleProposalCard.tsx` и
  `src/renderer/schedules/schedule-form.ts`: правка одного `ScheduleEditor.tsx` (или карточки, или формы) теперь гоняет
  четыре spec-а, с новым. Таблица — verification path: PR ждёт «Allow verification change» владельца.

Осталось: `schedules-assistant.spec.ts` локально не запускался (без локального e2e) — его проверяет CI; `pnpm test` целиком и
`ci-ok` — CI. Пункты 2 и 3 «Готово, когда» без строк evidence.
