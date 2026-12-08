# 03: ADR «Обзор Epic-а и правка руками»; Amendment-ы ADR-0005 и ADR-0002 для Silent mode

Type: task
Status: claimed 2026-12-08T21:17Z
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
- [ ] ADR-0005 и ADR-0002 несут датированные Amendment-ы из «Что строить», 2 и 3; ADR-0107 в diff-е нет.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Владелец принял ADR и оба Amendment-а.
  - needs: mac stable
