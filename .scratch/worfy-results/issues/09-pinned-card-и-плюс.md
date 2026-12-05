# 09: Pinned Card, «+» в панели и Pin в деталях Card-а

Type: task
Status: done 2026-12-05T20:51Z
PR: #2698
Branch: worfy-results/09
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 09; «Решение», 5; «Решено советником» («Pinned Card», «Linked machine»);
«Решения по реализации» («Права», «Где живёт состояние»); «Решения по test-ам», Seam 3; решение владельца Q26; истории
19, 20; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Card на Canvas — iframe со схемой `worfy-card` и мостом (`src/renderer/canvas/nodes/CardNode.tsx`,
  `src/renderer/canvas/card-bridge.ts`, ADR-0012).
- Одну Card и сейчас могут показывать несколько Node-ов (`docs/features/cards.md`, «Deleting»).
- Вид Schedules — `src/renderer/schedules/SchedulesView.tsx`.

## Что строить

1. Pinned Card — вкладка панели Project-а с живой Card, одна на Project. Тот же iframe с тем же мостом и теми же правами,
   что на Canvas. Node на Canvas не меняется.
2. Pin — в деталях Card-а (Results и Library); Unpin — на вкладке.
3. «+» в панели: Scheduled tasks (открывает вид Schedules) и Pin a Card.
4. Закреплённая Card — в папке данных Project-а; в репозиторий ничего не пишется.
5. Закрепить — запись: из окна Linked machine нельзя, отказ с причиной.

## Где в коде

- `src/renderer/project-panel/` — вкладка Pinned Card и «+» (новые файлы)
- `src/renderer/canvas/nodes/CardNode.tsx`, `src/renderer/canvas/card-bridge.ts`, `src/renderer/canvas/overlays/CardBridge.tsx`
- `src/main/layout/store.ts` или `src/main/projects/settings.ts` — где хранить закреплённую Card (выбор — в «Итог»)
- `src/renderer/schedules/SchedulesView.tsx`
- `test/unit/project-panel-pinned.test.tsx` (новый)

## Готово, когда

- [ ] Component test: Pin в деталях Card-а добавляет вкладку с живой Card; вторая Pin заменяет первую; Unpin убирает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-pinned.test.tsx` exit 0 · mac - · d99b3977c5c2d525e8829f9925c4f4ccfcfe1d8a
  - evidence: review pass · PR #2698 · - - · d7b654fb86cb25aa46bf5e2fa14a82f5b227cfe9
- [ ] Component test: Card во вкладке отвечает через тот же мост, что на Canvas; Node на Canvas не изменился.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-pinned.test.tsx` exit 0 · mac - · d99b3977c5c2d525e8829f9925c4f4ccfcfe1d8a
  - evidence: review pass · PR #2698 · - - · d7b654fb86cb25aa46bf5e2fa14a82f5b227cfe9
- [ ] Component test: «+» → Scheduled tasks открывает вид Schedules; «+» → Pin a Card.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-pinned.test.tsx` exit 0 · mac - · d99b3977c5c2d525e8829f9925c4f4ccfcfe1d8a
  - evidence: review pass · PR #2698 · - - · d7b654fb86cb25aa46bf5e2fa14a82f5b227cfe9
- [ ] Component test: окно Linked machine — закрепить нельзя, причина видна.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-pinned.test.tsx test/contract/pinned-card-ipc.test.ts` exit 0 · mac - · d99b3977c5c2d525e8829f9925c4f4ccfcfe1d8a
  - evidence: review pass · PR #2698 · - - · d7b654fb86cb25aa46bf5e2fa14a82f5b227cfe9
- [ ] Закреплённая Card переживает перезапуск и лежит в папке данных Project-а; в репозиторий ничего не записано (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pinned-card-ipc.test.ts test/unit/project-panel-pinned.test.tsx` exit 0 · mac - · d99b3977c5c2d525e8829f9925c4f4ccfcfe1d8a
  - evidence: review pass · PR #2698 · - - · d7b654fb86cb25aa46bf5e2fa14a82f5b227cfe9
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47562817458/job/145816605953 · ci - · d7b654fb86cb25aa46bf5e2fa14a82f5b227cfe9

## Итог

Вкладка Pinned Card панели Project-а, «+» в её шапке и Pin в деталях Card-а; закреплённая Card — в папке данных
Project-а.

- **Где хранится** — новый файл `<Project data folder>/pinned-card.json` (`{ "cardId": "<id>" | null }`),
  `src/main/projects/pinned-card.ts`, рядом с `settings.json` и `asks.json`. Не `settings.json`
  (`src/main/projects/settings.ts`) и не Layout (`src/main/layout/store.ts`): у `settings.json` схема общая с
  шаблонами действий и свои правила «поле, которого нет, сохраняется», а запись в Layout меняла бы Canvas, что ticket
  запрещает. Unpin пишет `cardId: null`, файл не удаляется.
- **Каналы** — `src/shared/ipc/pinned-card.ts`: `pinnedCard.get` (`project`, `read`) и `pinnedCard.set` (`project`,
  `write`); handler — `src/main/ipc/pinned-card.ts`. `pinnedCard.set` отказывает каждому вызову через Link
  (`isRemoteCall`) при любом уровне доступа, текстом `PIN_ON_OWN_MACHINE` (ADR-0120, пункт 6); `pinnedCard.get` — с
  правом Project-а, Project «только на этой Machine» для Linked machine не существует, как у Asks. Оба канала внесены
  в списки `test/unit/link-access.test.ts`.
- **Вкладка** — `src/renderer/project-panel/PinnedCardTab.tsx`: тот же iframe, что у Node-а Card на Canvas.
  `useCard`, `frameUrl` и `CARD_SANDBOX` вынесены из `CardNode.tsx` в новый `src/renderer/canvas/nodes/card-frame.ts`
  (правило lint `react-refresh/only-export-components` не даёт экспортировать hook из файла компонента). Обёртка
  iframe несёт `data-card-id`, поэтому мост Card API окна (`overlays/CardBridge.tsx`, `cardFrames`) находит и эту
  рамку и отвечает ей с теми же правами, что Node-у; код моста не менялся, только комментарий.
- **Состояние окна** — `src/renderer/project-panel/pinned-card.ts`: `pinnedCard.get` при первом показе панели
  Project-а, `setPinnedCard` для Pin и Unpin; Pin открывает вкладку (`tab.ts`: новая вкладка `pinned`).
- **«+»** — `src/renderer/project-panel/PanelPlus.tsx`, меню kit-а «Add to the Project panel»: Scheduled tasks —
  `setView('schedules')` (вид Schedules сам ставит открытый Project первым, `SchedulesView.tsx` не менялся); Pin a Card
  — список Card-ов Project-а из Results на месте вкладки, с «← Back».
- **Pin в деталях Card-а** — `PinAction` в `open-result.tsx` под `CardDetail`; `ResultPicture.tsx` не менялся. Library
  (Ticket 06) открывает Card-ы через тот же `openResult` и получает Pin без своей правки.
- Feature page `docs/features/sessions.md` — абзац о «+» и Pinned Card, вкладки в списке, строка таблицы файлов.
- Tests: `test/unit/project-panel-pinned.test.tsx` (7, component), `test/contract/pinned-card-ipc.test.ts` (4,
  handler-ы через `registerIpc`). Часть про main сначала лежала в файле `.tsx`, но `tsconfig.test.web.json` не
  пускает в него код main — вынесена в contract test. Файлы test-ов написаны вместе с первым наброском кода, а не до
  него; красными их показали mutant-ы.
- Mutant-ы (6), все красные: handler без отказа через Link; вкладка Pinned Card не появляется; обёртка без
  `data-card-id` (мост не отвечает); Scheduled tasks открывает не Schedules; окно Linked machine может закрепить;
  вторая Pin не заменяет первую.

Решено по ходу, где Ticket и spec молчат:

- Вкладка называется «Pinned Card» (термин глоссария), стоит последней и есть только пока Card закреплена; без неё
  панель показывает Work. Вкладки при нехватке места прокручиваются вбок без полосы.
- Окно Linked machine вкладку видит (чтение) и показывает Card так же, как Node на Canvas, но Pin, Pin a Card и Unpin
  неактивны, причина — строкой рядом. Unpin — тоже запись и тоже отказ через Link.
- Pin a Card берёт Card-ы из списка Results (тот же `results.get`), новейшие сверху; без Card-ов — «This Project has no
  Cards yet.».
- Событие об изменении закрепления другим окнам не рассылается: окно читает его при первом показе панели и меняет
  только своим Pin и Unpin.
- Pin в деталях уже закреплённой Card просто открывает её вкладку; отдельного «Pinned» в деталях нет.
- Card, папки которой нет, во вкладке — «Card files missing», как на Canvas.
