# 03: ADR «Обзор Epic-а и правка руками»; Amendment-ы ADR-0005 и ADR-0002 для Silent mode

Type: task
Status: done 2026-12-08T21:48Z
PR: #2802
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решение», 5; «Решения владельца» (возражения критика 1–3, правила Silent
mode); «Решено советником» («Код продукта только читается», «Источник чтения», «Linked machine», «Файл при записи»);
«Риски» («В Silent mode worfy начинает писать файлы Workflow folder»); [записка для
Orchestrator-а](../../../docs/product/epic-overview/для-orchestrator-а-worfy-epic-overview.md), пункт 3; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- worfy ничего не пишет в репозиторий Project-а; собственное состояние — только в папке данных worfy
  (`docs/adr/0005-worfy-own-state-inventory.md`).
- worfy — вид над workflow и не владеет его состоянием (`docs/adr/0002-worfy-is-a-view-over-the-workflow.md`).
- Full mode читает workflow из commit-а main, не из checkout-а (`docs/adr/0107-workflow-read-from-main-branch.md`); Silent
  mode — Workflow folder с диска (ADR-0042, `src/main/workflow/main-ref.ts:12`).
- Последний ADR на `032f0636a` — 0122. Номер нового ADR — свободный при заведении, его называет бриф.

## Что строить

Бриф implementer-а этого Ticket-а называет все три документа ниже: Amendment implementer пишет, только если бриф его
называет.

1. **Новый ADR «Обзор Epic-а и правка руками»**, по-русски, вторая строка «Дата: … Статус: принят.»:
   - обзор Epic-а — вид на всё окно; что он читает в каждом режиме и где граница чтения;
   - правка по разделам: текст spec-а, Ticket-ов и материалов-документов; код продукта только читается; строки шапки
     Ticket-а только для чтения (их пишет только `bin/ticket`);
   - несохранённая правка Full mode и прежние версии файлов — собственное состояние worfy в папке данных; обзор
     показывает правку поверх main с пометкой «not in main yet»;
   - «Save» в Full mode — сообщение Orchestrator-у: commit в ветку от main и docs PR, как `product_save`; поверх файла,
     который main изменил после версии правки, никто не пишет;
   - «Save» в Silent mode — запись в Workflow folder со сверкой версии, без PR; «Undo» из папки данных в обоих режимах;
   - окончания строк и кодировка файла сохраняются; на Linked machine правка только при Full access (ADR-0066).
2. **Amendment ADR-0005** — датированная строка: исключение только для Silent mode — worfy пишет в Workflow folder
   правку человека, сделанную в обзоре; больше ничего.
3. **Amendment ADR-0002** — датированная строка: в Silent mode worfy пишет файл по правке человека; в Full mode commit
   делает Orchestrator, как сейчас.
4. **ADR-0107 не меняется**: Full mode по-прежнему читает main и не пишет в checkout.

## Где в коде

- `docs/adr/` — новый ADR (номер из брифа)
- `docs/adr/0005-worfy-own-state-inventory.md`, `docs/adr/0002-worfy-is-a-view-over-the-workflow.md` — Amendment-ы

## Test-ы

Кода нет. Форму ADR проверяет существующий test порядка ADR (`test/unit/docs-adr-order.test.ts`) в `pnpm test`.

## Готово, когда

- [ ] Новый ADR по форме проекта называет все решения из «Что строить», 1, со ссылкой на spec.
  - evidence: commit pass · worfy-epic-overview/03: ADR-0123 Epic overview and hand edit; Silent mode Amendments of ADR-0005 and ADR-0002 · - - · f6c70b160a6f527335345b64ecb3d036c2d5e586
  - evidence: review pass · PR #2802 · - - · bef07be641df11d54e47d97e7f3796cdedd4decf
- [ ] ADR-0005 и ADR-0002 несут датированные Amendment-ы из «Что строить», 2 и 3; ADR-0107 в diff-е нет.
  - evidence: commit pass · worfy-epic-overview/03: ADR-0123 Epic overview and hand edit; Silent mode Amendments of ADR-0005 and ADR-0002 · - - · f6c70b160a6f527335345b64ecb3d036c2d5e586
  - evidence: review pass · PR #2802 · - - · bef07be641df11d54e47d97e7f3796cdedd4decf
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48166490941/job/147835595446 · ci - · bef07be641df11d54e47d97e7f3796cdedd4decf
- [ ] (вручную) Владелец принял ADR и оба Amendment-а.
  - needs: mac stable

## Итог

Только документы, кода нет. Номер 0123 был свободен: preflight на `faaa3e28f` — «next free 0123».

- **ADR-0123** — `docs/adr/0123-epic-overview-and-hand-edit.md`, восемь пунктов: обзор Epic-а — вид на всё окно; что он
  читает в Full mode (commit main и поверх несохранённые правки) и в Silent mode (Workflow folder), граница чтения как у
  `workflowPlaces`; правка по разделам только текста spec-а, Ticket-ов и материалов-документов, код продукта и строки
  шапки Ticket-а только для чтения; несохранённая правка и прежние версии — в `WORFY_DATA_DIR`, пометка «not in main
  yet»; «Save» в Full mode — сообщение Orchestrator-у на commit в ветку от main и docs PR, поверх изменённого main никто
  не пишет; «Save» в Silent mode — запись в Workflow folder со сверкой версии, без PR; «Undo» из папки данных в обоих
  режимах; окончания строк, кодировка и BOM сохраняются; на Linked machine правка только при Full access (ADR-0066).
- **Amendment ADR-0005 от 2026-12-08** — исключение только для Silent mode: worfy пишет в Workflow folder правку
  человека, сделанную в обзоре, больше ничего; для Full mode — новые места состояния в `WORFY_DATA_DIR`.
- **Amendment ADR-0002 от 2026-12-08** — в Silent mode worfy пишет файл по правке человека; в Full mode commit делает
  Orchestrator, как сейчас; строки шапки пишет только `bin/ticket`.
- ADR-0107 в diff-е нет.

Решено по ходу, где Ticket и spec молчат (в ADR помечено как довод этого ADR):

- Пометка «not in main yet» и запись правки уходят, когда файл в main совпал с текстом правки.
- «Undo» в Silent mode пишет прежнюю версию той же записью и с той же сверкой версии.
- Канал правки строк шапки не меняет, а у шапки нет кнопки «Edit».
- Имена файлов в `WORFY_DATA_DIR` и сколько прежних версий держать — за Ticket-ом 10.

Проверка: раздел «Test-ы» этого Ticket-а говорит, что форму ADR проверяет `test/unit/docs-adr-order.test.ts`, но тот
test читает свои fixture-файлы, а не `docs/adr/` репозитория. Поэтому форма и состав проверены отдельной проверкой вне
git (красная до документов: 12 провалов; зелёная после; три mutant-а — «Статус: предложен», Amendment ADR-0002 без
даты, правка ADR-0107 — каждый красный). `pnpm lint` и `pnpm typecheck` — exit 0, test-ы документов
(`docs-adr-order`, `docs`, `adr-section`) — exit 0. Полный `pnpm test` и `ci-ok` — в CI.
