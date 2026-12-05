# 06: Library, «View all» и строка Code stories под плитками

Type: task
Status: claimed 2026-12-05T19:43Z
Branch: worfy-results/06
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 06; «Решение», 1 и 2; «Решено советником» («Results» — строка Code stories;
«Library»; «Linked machine»); «Решения по test-ам», Seam 1 и Seam 3; решение владельца Q56; истории 2, 3, 15, 16, 17,
18, 22; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Code stories появляются по 10–27 в день (замер spec-а); плитками они вытеснили бы всё остальное, поэтому они —
  одной строкой под плитками и строками в Library (Q56).
- Command palette — `src/renderer/palette/commands.ts`.

## Что строить

1. Под плитками Results — строка «N Code stories since yesterday →»: счёт от начала вчерашнего дня; когда их нет,
   строки нет. Строка и «View all» появляются вместе с Library.
2. Library — слой поверх окна, Esc закрывает. Открывается из «View all», из строки Code stories (сразу с фильтром Code
   stories) и из Command palette, в том числе на Canvas. Новой View button нет.
3. По дням: сверху плитки, под ними Code stories строками — название, PR, Ticket.
4. Фильтр: All, Cards, Prototypes, Screenshots, Code stories. Поиск — по названию, Ticket-у, PR и Session.
5. У каждого результата — Ticket, PR и Session, из которых он вышел.
6. Сначала 300 новейших, дальше «Show older». Картинки грузятся только видимые.
7. Linked machine: список виден, вместо картинок — placeholder.
8. Library проходится клавиатурой; screen reader слышит вид, название и время.

## Где в коде

- `src/renderer/results/` (новая папка; `Library.tsx` — имя-предложение)
- `src/shared/results/` (новая папка Ticket-а 03) — дни, фильтр и поиск (чистые функции)
- `src/renderer/project-panel/` (новая папка Ticket-а 03 Epic-а `worfy-project-panel`) — строка Code stories и «View all»
- `src/renderer/palette/commands.ts`
- `test/unit/library.test.ts` (новый), `test/unit/library-view.test.tsx` (новый)

## Готово, когда

- [ ] Unit test-ы: счёт Code stories от начала вчерашнего дня; дни Library; фильтр по виду; поиск по названию, Ticket-у,
      PR и Session.
- [ ] Component test: строка Code stories открывает Library с фильтром Code stories; «View all» — без фильтра; Esc
      закрывает.
- [ ] Component test: Library открывается из Command palette на Canvas.
- [ ] Component test: 300 новейших, «Show older» добавляет следующие; картинки грузятся только видимые.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
