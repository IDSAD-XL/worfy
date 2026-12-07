# 13: Results с картинками в окне Linked machine

Type: task
Status: claimed 2026-12-07T13:37Z
Branch: worfy-results/13
Blocked by: 08, 12
Source: владелец 2026-12-06, скриншот Results в Work panel; [ADR-0120](../../../docs/adr/0120-results-and-library.md),
Amendment 2026-12-06 (решение владельца) — пункт 6 и раздел «Considered Options» («На Linked machine — картинки с
Machine Project-а») отменены; spec.md, Q28 и «Решено советником», «Linked machine» (обе строки отсылают к Amendment-у)

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Окно Linked machine получает список Results без картинок: handler `results.get` (`src/main/ipc/results.ts:30`)
  для вызова через Link (`isRemoteCall`, `src/main/link/caller.ts:20-25`) заменяет каждую картинку на
  `noImage('other-machine')` (`withoutImages`, `src/shared/results/rules.ts:228-229`). Плитка пишет «Preview on the
  other Machine» (`src/renderer/project-panel/ResultPicture.tsx:48-53`).
- Каналы списка — `project` / `read` (`src/shared/ipc/results.ts:24-30`): при Read only окно Linked machine их видит
  (`test/unit/link-access.test.ts:355-358`). Доступ Link-а один на Machine, не на Project: выключен, Read only или
  Full access (`src/main/link/remote-calls.ts:37-45`).
- Картинки идут по протоколу `worfy-image://`. Через Link (`images.file`, `src/shared/ipc/images.ts:35-47`, тоже
  `project` / `read`) другой Machine отдаются только картинки Canvas-а и копии картинок Session-ов
  (`appSharedImageStore`, `src/main/images/stores.ts:4-6`, `:27`; `src/main/ipc/images.ts:16`; источник на стороне
  окна — `src/main/images/remote.ts:1-7`). Evidence — только своему окну (`src/shared/images.ts:25-31`). PR #2710
  (Ticket 07) добавляет store картинок Card-ов `card-pictures-<project label>` — тоже только своему окну.
- Файл идёт по Link кусками до 4 MB: `readFileChunk` и `fetchLinkedFile`, `src/main/link/file-chunks.ts:27`, `:85`
  (так ходят `cards.file` и `images.file`).
- Прототип в окне Linked machine: toast «File is on <Machine>» (`src/renderer/project-panel/open-result.tsx:50`,
  `src/renderer/machines/useFileElsewhere.ts:33-45`). Evidence без картинки — тот же toast (`open-result.tsx:53-56`).
- PR #2710 занимает имена `results.picture.start` и `results.picture.wait` (`local`: снимок Card-а только для окна
  своей Machine). Поэтому новый канал файла назван `results.file`, а не `results.picture`.
- Телефон: клиента на телефоне в репозитории нет. `src/renderer` и `src/main` не содержат страницы для телефона
  (grep `phone` 2026-12-06 — только права web-страниц в `src/main/window.ts:326-335`); клиенты Link — только окна
  worfy на другой Machine. Телефон — направление 2 исследования конкурентов 2026-11-14, не построено
  (`.scratch/worfy-code-stories/spec.md:300`, `.scratch/worfy-assistant/spec.md:429`). В этом Ticket-е телефона нет.

## Что строить

1. **Канал `results.file`** — `project` / `read`. Вход: `projectId`, `resultId`, `part` (`light`, `dark` или
   `prototype`), `offset`, `length` (не больше `FILE_CHUNK_BYTES`). Пути вход не несёт: main этой Machine находит
   Result по id в своём списке этого Project-а (hub `src/main/results/hub.ts`) и читает только его файл — картинку
   Card-а темы `part` (store #2710), файл Evidence из commit-а его строки (`src/main/images/stores.ts`, ADR-0120
   пункт 5) или `.html` прототипа из папки темы (схема Ticket-а 08). Ответ — `cardFileAnswerSchema`, кусками
   `readFileChunk`.
   - Отказ: Project не этой Machine; id, которого нет в списке Project-а; `part`, которого у Result-а нет; файл больше
     предела. Предел: картинки — 8 MB (`EVIDENCE_FILE_LIMIT_BYTES`, `src/shared/images.ts:105`;
     `CARD_PICTURE_LIMIT_BYTES` #2710), прототип — предел в «Итог».
   - Другой путь — расширить `appSharedImageStore` (`images.file`) store-ами картинок Card-ов и Evidence. Можно, если
     так же держатся отказы выше и Evidence читается из commit-а; выбор и довод — в «Итог».
2. **Список для Linked machine с картинками.** `withoutImages` и ветка `isRemoteCall` в `src/main/ipc/results.ts:30`
   больше не прячут картинки; адрес картинки в окне Linked machine ведёт к `results.file` (или к `images.file` с
   machine label, как `src/main/images/remote.ts`). Плитка «Preview on the other Machine» остаётся только для worfy на
   другой стороне, который `results.file` ещё не знает (канал неизвестен — placeholder, без ошибки).
3. **Card.** Окно Linked machine открывает детали Card-а с её картинкой (`CardDetail`,
   `src/renderer/project-panel/ResultPicture.tsx:84`). Pin из окна Linked machine по-прежнему нельзя (Ticket 09,
   ADR-0120 пункт 6, третий абзац — не меняется).
4. **Прототип.** Открывается в просмотрщике Ticket-а 12; файл приходит по `results.file` и отдаётся странице схемой
   просмотрщика с тем же CSP и тем же sandbox. На диск Linked machine пишется не больше кэша в её папке данных; кэш
   чистится при закрытии просмотрщика и при старте worfy. Вторая кнопка «Open in the default program» в окне Linked
   machine — toast «File is on <Machine>», как сейчас.
5. **Evidence.** Скриншот и клип открываются поверх окна, как у своей Machine (`open-result.tsx:53-61`); клип играет.
6. **Доступ.** Смотреть картинки, детали Card-а и прототип — чтение: работает при Read only и при Full access. Pin —
   отказ при любом доступе (как сейчас). Других действий с записью Ticket не добавляет.

## Где в коде

- `src/shared/ipc/results.ts` — канал `results.file` (после #2710 там же `results.picture.start`/`.wait`)
- `src/main/ipc/results.ts:30` — убрать `withoutImages` для Link; handler `results.file`
- `src/shared/results/rules.ts:228-229` — `withoutImages` (удалить или оставить для старого worfy на той стороне)
- `src/main/results/hub.ts`, `src/main/results/sources.ts` — найти Result по id
- `src/main/link/file-chunks.ts:27`, `:85` — куски файла
- `src/main/images/stores.ts:4-6`, `:27`, `:142`; `src/main/ipc/images.ts:16`; `src/main/images/remote.ts` — если
  выбран путь через `images.file`
- `src/renderer/project-panel/ResultPicture.tsx:48-53`, `:84` — плитка и деталь Card-а в окне Linked machine
- `src/renderer/project-panel/open-result.tsx:49-61` — прототип и Evidence в окне Linked machine
- просмотрщик Ticket-а 12 (`src/renderer/results/PrototypeViewer.tsx` — имя из 12) и схема прототипа Ticket-а 08
- `test/contract/results-list.test.ts`, `test/contract/results-file.test.ts` (новый)
- `test/unit/link-access.test.ts:355-358` — `results.file` в списке каналов чтения
- `test/e2e/results-linked.spec.ts` (новый) — по образцу `test/e2e/linked-images.spec.ts` и
  `test/e2e/linked-read-only.spec.ts` (`launchApp`, `linkThroughUi`, `setProjectsAccess` — `test/e2e/helpers.ts:308`,
  `:935`, `:878`)
- `scripts/e2e-specs.table.json` — строка нового spec-а (путь проверок: PR ждёт отметку `owner`)
- `docs/features/sessions.md` (абзац о Results, строки ~483-500), `docs/features/link.md` — что видно с Linked machine

## Готово, когда

- [ ] Contract test `results.file`: чужой Project, id не из списка, `part`, которого нет, файл больше предела — отказ;
      картинка Card-а, Evidence из commit-а и прототип приходят целыми кусками.
- [ ] Test доступа Link: `results.file` — канал чтения; при Read only отвечает, Pin — отказ при любом доступе.
- [ ] e2e на двух worfy (A и B связаны): A открывает Project B — плитки Card-а, прототипа и скриншота с картинками;
      деталь Card-а с картинкой; прототип в просмотрщике 12, на диске A после закрытия нет файла прототипа.
- [ ] Старый worfy на другой стороне (канал неизвестен) — плитка «Preview on the other Machine», без ошибки (test).
- [ ] Feature pages говорят, что с Linked machine видны картинки и прототип.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: на ПК, связанном с Mac, открой Project Mac-а, посмотри Results и Library, открой Card и
      прототип → Должно быть: картинки как на Mac, прототип внутри worfy на ПК.
  - needs: mac stable, windows stable
