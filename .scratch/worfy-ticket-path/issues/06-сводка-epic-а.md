# 06 — Сводка Epic-а в шапке Epic frame: возвраты по Ticket-ам Epic-а, самые частые первыми

Type: task
Status: open
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решение», пункт 4; «Решения владельца», 2026-12-04, ответы на вопросы 1–3
(сводка по кнопке; «причина неизвестна» отдельной строкой; вариант A, список по частоте); «Решено советником» («Чтение и
квота GitHub»); «Решения по реализации» («Сводка Epic-а»); «Решения по test-ам», Seam 2 и Seam 3; истории 8, 12, 13, 15;
«Волны», Wave 3; [записка для Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md),
«Сводка Epic-а, Ticket 6», «Сводка может переехать»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Сводки возвратов по Epic-у нет нигде: не видно, на какой Stage Ticket-ы возвращаются чаще всего.
- В шапке Epic frame есть действия «N sessions» и «Code story».
- По spec-у сводка Epic-а из 28 Ticket-ов стоит до 84 вызовов `gh` один раз, по кнопке. Есть способ дешевле, его не
  пробовали: `gh pr list --search head:<epic>/` ищет ветки по префиксу (`src/main/github/prs.ts`) и одним поиском отдал
  бы PR-ы всех веток Epic-а.
- Владелец открыл тему Product Session `epic-overview` (обзор Epic-а целиком,
  [map.md](../../../docs/product/epic-overview/map.md)). Если тот Epic пойдёт раньше, сводка может встать в обзор, а не
  в шапку Epic frame. Это решает владелец в той теме; до его решения Ticket строит сводку в шапке Epic frame, как в
  spec-е.

## Что строить

1. Действие в шапке Epic frame рядом с «N sessions» и «Code story» открывает сводку Epic-а.
2. Сводка читает пути всех Ticket-ов Epic-а через reader Ticket-а 03 один раз, по нажатию, с индикатором чтения.
   Если поиск по префиксу ветки `head:<epic>/` даёт PR-ы Epic-а одним вызовом — брать его; PR называет число вызовов
   на Epic до и после.
3. Вид — вариант A прототипа: возвраты по парам «откуда → куда», самые частые первыми, например
   `Agent review → Implementing ×14`. Возвраты «новый commit · причина неизвестна» — отдельной строкой.
4. Без вызовов модели; на диск ничего не пишется.

## Где в коде

- `src/renderer/canvas/nodes/EpicFrameNode.tsx` — шапка Epic frame
- `src/renderer/canvas/actions/EpicSessionHistory.tsx` и `src/renderer/canvas/actions/EpicStory.tsx` — действия «N
  sessions» и «Code story», соседи и образец
- `src/main/github/prs.ts` — вызовы `gh` для PR, поиск по `head:`
- `docs/product/affectui/prototype-ticket-path.html` — прототип, сводка вариант A

## Готово, когда

- [ ] Component test-ы: сводка — пары «откуда → куда» со счётом, самые частые первыми; «причина неизвестна» отдельной
      строкой; индикатор чтения, пока идёт чтение.
- [ ] Contract test на fake `gh`: сводка читает только по нажатию; число вызовов на Epic из 28 Ticket-ов не больше 84.
- [ ] axe без нарушений; действие открывается с клавиатуры.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
