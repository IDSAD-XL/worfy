# 13: Results с картинками в окне Linked machine

Type: task
Status: done 2026-12-07T14:28Z
PR: #2780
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-file.test.ts` exit 0 · mac dev · 5e01cba6efb13682a233b7e5191afed9594df0aa
  - evidence: review pass · PR #2780 · - - · e2b69401edbb9c7d9805e15dbd0ffeb1f8699bae
- [ ] Test доступа Link: `results.file` — канал чтения; при Read only отвечает, Pin — отказ при любом доступе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/contract/results-file.test.ts` exit 0 · mac dev · 5e01cba6efb13682a233b7e5191afed9594df0aa
  - evidence: review pass · PR #2780 · - - · e2b69401edbb9c7d9805e15dbd0ffeb1f8699bae
- [ ] e2e на двух worfy (A и B связаны): A открывает Project B — плитки Card-а, прототипа и скриншота с картинками;
      деталь Card-а с картинкой; прототип в просмотрщике 12, на диске A после закрытия нет файла прототипа.
  - evidence: review pass · PR #2780 · - - · e2b69401edbb9c7d9805e15dbd0ffeb1f8699bae
- [ ] Старый worfy на другой стороне (канал неизвестен) — плитка «Preview on the other Machine», без ошибки (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/card-snapshot.test.tsx test/unit/project-panel-results.test.tsx test/contract/results-file.test.ts` exit 0 · mac dev · 5e01cba6efb13682a233b7e5191afed9594df0aa
  - evidence: review pass · PR #2780 · - - · e2b69401edbb9c7d9805e15dbd0ffeb1f8699bae
- [ ] Feature pages говорят, что с Linked machine видны картинки и прототип.
  - evidence: commit pass · worfy-results/13: show the pictures and the prototype of a Linked machine's Results · - - · 5e01cba6efb13682a233b7e5191afed9594df0aa
  - evidence: review pass · PR #2780 · - - · e2b69401edbb9c7d9805e15dbd0ffeb1f8699bae
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47838182929/job/146708167924 · ci - · e2b69401edbb9c7d9805e15dbd0ffeb1f8699bae
- [ ] (вручную) Сделай: на ПК, связанном с Mac, открой Project Mac-а, посмотри Results и Library, открой Card и
      прототип → Должно быть: картинки как на Mac, прототип внутри worfy на ПК.
  - needs: mac stable, windows stable

## Итог

Окно на Project-е Linked machine показывает те же картинки Results, что окно её Machine: плитки Results и Library,
деталь Card-а, строки In work; клип играет, скриншот открывается поверх окна, прототип — в просмотрщике Ticket-а 12.
Своих снимков такое окно не делает: картинку снимает Machine Project-а для своего окна.

**Выбор: новый канал `results.file`, не расширение `images.file`.** `images.file` называет файл именем в store; для
Evidence из commit-а и для `.html` прототипа нужен был бы путь и отдельные правила. `results.file` (`project` /
`read`, `src/shared/ipc/results.ts`) несёт `projectId`, `resultId`, `part` (`light`, `dark`, `prototype`), `offset`,
`length` — без пути. Machine Project-а находит Result в своём списке (`ResultsHub.find`) и читает только его файл
(`src/main/results/result-files.ts`): картинку Card-а или прототипа — из store картинок Card-ов, Evidence — из commit-а
его строки (файл commit-а приходит с `mtimeMs` 0), `.html` — через `resolvePrototypeFile`. Отказы: Project не этой
Machine — ошибка handler-а; id не из списка и `part`, которого у Result-а нет, — `missing`; файл больше 8 MB —
`too-large` (`RESULT_FILE_LIMIT_BYTES` = `EVIDENCE_FILE_LIMIT_BYTES`). Предел прототипа — 8 MB
(`PROTOTYPE_FILE_LIMIT_BYTES`): `resolvePrototypeFile` сам не отдаёт файл больше, поэтому такой прототип — `missing`,
и в окне Linked machine он не открывается.

**Адрес в окне.** `worfy-image://results.<machine label>/<resultId>?project=…&part=light|dark&key=…`
(`resultFileUrl`, `src/shared/images.ts`); `key` — имя файла картинки, commit строки Evidence или время Result-а, так
что новый файл — новый адрес. Протокол (`src/main/images/protocol.ts`) отдаёт файл, который main получил через
`src/main/images/remote.ts`; клип — диапазонами (`rangedResponse`). shortcut: копий `?width=` для файлов Linked
machine нет — плитка декодирует скриншот целиком (комментарии в `ResultPicture.tsx` и `protocol.ts`).

**Прототип.** `results.prototype.open` получил необязательный `machine`. main окна берёт `.html` по `results.file` в
кэш `<папка данных>/linked-prototypes/<token>/<file>` (`src/main/results/linked-prototypes.ts`) и отдаёт его схемой
`worfy-prototype://prototypes-<project label>.<machine label>/…` с тем же CSP и теми же стенами, что у своего
прототипа (`prototype-pages.ts`, `prototype-viewer.ts`). Кэш удаляется при закрытии просмотрщика и при уничтожении
окна; весь каталог очищается при старте worfy (`src/main/index.ts`). «Open in the default program» в окне Linked
machine — toast «File is on <Machine>».

**Старый worfy.** `withoutImages` удалён; причина `other-machine` осталась в схеме для старого B: такая плитка —
«Preview on the other Machine». Тот же placeholder — когда файл не пришёл (B не знает `results.file`, 502 у протокола)
и когда id Machine не даёт machine label. Старый A с новым B строит локальные адреса, получает 404 и рисует плитку
без картинки: это принятая деградация, без ошибки. Pin через Link по-прежнему отказ при любом доступе.

**Файлы вне списка Ticket-а** (каждый нужен для пути файла): `src/main/images/protocol.ts`, `remote.ts`, `stores.ts`
(комментарий), `src/main/ipc/images.ts` (комментарий), `src/main/index.ts` (очистка кэша), `card-pictures.ts`
(`prototypeResultId` переехал в `rules.ts`), `prototype-pages.ts`, `prototype-viewer.ts`, `ResultOverlay.tsx`,
`src/shared/results/result.ts` (комментарий), новые `result-files.ts` (main и renderer), `linked-prototypes.ts`.

**Проверки.** Contract `test/contract/results-file.test.ts` (14 test-ов: отказы, целые куски, Evidence из commit-а,
сторона A с диапазонами и 502, Read only и Full access через настоящее соединение Link); `link-access.test.ts`,
`results-list.test.ts`, `prototype-viewer.test.ts`, `prototype-scheme.test.ts`, `card-snapshot.test.tsx`,
`project-panel-results.test.tsx`. Mutant-ы, все красные: `result-files.ts` не читает commit; снимок в окне Linked
machine не закрыт machine label-ом; `forget` просмотрщика не удаляет кэш; протокол пускает `part` `prototype`;
`page()` просмотрщика не сравнивает machine label. `pnpm typecheck`, `pnpm lint` — exit 0. e2e
`test/e2e/results-linked.spec.ts` (B снимает картинки, A при Read only открывает Library B, деталь Card-а, прототип в
просмотрщике и пустой кэш после закрытия) локально не запускался — только в CI. Пункт «(вручную)» ждёт владельца.
