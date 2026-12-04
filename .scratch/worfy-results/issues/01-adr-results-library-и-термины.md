# 01: ADR — Results, Library, времена результатов, Evidence из commit-а; термины глоссария

Type: task
Status: claimed 2026-12-04T19:38Z
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 01; «Решение», 1, 2, 4; «Решено советником» («Results», «Время результата»,
«Откуда результат», «Открыть», «Library», «Linked machine»); «Решения по реализации» («Два ADR», «Глоссарий», «Где
живёт состояние»); решения владельца Q26, Q28, Q30, Q48, Q56; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Общего списка того, что сделала работа Project-а, нет: Card-ы на Canvas, скриншоты Evidence внутри Ticket-а,
  прототипы — файлами в папках тем, Code stories — у Ticket-а.
- Строки Evidence worfy читает из commit-а main (`src/main/workflow/reader.ts:488-506`, ADR-0107), а файлы — с диска
  (`src/main/images/stores.ts:40-47`).
- Последний занятый номер ADR на `25e426465` — 0118; Epic `worfy-project-panel` берёт следующий. Номер этого ADR —
  свободный при заведении. Второй ADR Epic-а (картинка Card-а и прототипа) пишет spike, Ticket 02.

## Что строить

1. ADR по-русски, вторая строка «Дата: … Статус: принят.»:
   - что считается результатом (Card, прототип темы Product Session, скриншот и клип Evidence, Code story), плитки только
     с картинкой, Code stories — строкой (Q56);
   - Results в панели и Library: где, порядок, один ряд или сетка 2×2 (Q30), 7 дней тишины;
   - время результата по видам (Card — последнее изменение файлов; прототип — диск или commit; скриншот, клип и Code
     story — commit на main; Code story кнопкой — когда сохранена) и `git log` отдельным процессом;
   - происхождение результата (Ticket, PR, Session, тема);
   - файл Evidence из того же commit-а main, что и его строка (Q48);
   - Linked machine: список виден, вместо картинок — placeholder (Q28).
2. Amendment ADR-0107 (файлы Evidence из commit-а) и ADR-0005 (закреплённая Card и картинки — папка данных Project-а) —
   датированные строки.
3. `CONTEXT.md`: Result, Library, Pinned Card.

## Где в коде

- `docs/adr/` — новый ADR (номер проверить при заведении)
- `docs/adr/0107-workflow-read-from-main-branch.md`, `docs/adr/0005-worfy-own-state-inventory.md`
- `CONTEXT.md`

## Готово, когда

- [ ] ADR принят по форме проекта и называет все решения из «Что строить», 1, со ссылками на spec.
- [ ] ADR-0107 и ADR-0005 несут датированные Amendment-ы.
- [ ] В `CONTEXT.md` есть Result, Library и Pinned Card.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
