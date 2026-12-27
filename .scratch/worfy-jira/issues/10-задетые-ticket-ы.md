# 10: Задетые Ticket-ы, решение по изменению и Ask-и в Needs you

Type: task
Status: open
Blocked by: 06, 07, 08
Source: [spec.md](../spec.md), «Основной путь», 7; «Сбои и границы»; «Швы в коде» («Needs you»); «Решено владельцем», 11; «Решения Orchestrator-а»; «Wave-ы», Wave 8

Кто: агент. Глубина review — `medium`. Номера строк — по main `225fe6286`.

## Что получает человек

У изменения в Jira написано, какие Ticket-ы worfy оно задевает. Человек решает одной кнопкой: принять, завести новый Ticket или
пропустить. Если он не смотрит в вид Jira, об изменении напомнит Needs you — одной строкой на Jira epic.

## Что строить

### 1. Задетые Ticket-ы

- Ticket задет, если его строка `Jira:` называет изменившуюся story и он принадлежит Epic-у плана, который эту story взял. Показаны номер,
  название и состояние Ticket-а. Перенесённая story узнаётся и по прежнему ключу: строки в Ticket-ах worfy не трогает.
- Story никто не взял — «no Tickets yet», задет только ответ.

### 2. Три решения

| Кнопка | Что делает |
|---|---|
| **Accept** | принята к сведению; у story в плане правка входит в основу этого плана |
| **New Ticket** | готовый текст для Orchestrator-а: что было, что стало, ключ story, задетые Ticket-ы. Текст попадает в поле ввода, отправляет человек |
| **Ignore** | правка уходит из списка, основа прежняя |

- Каждое решение — об одной правке. Другие правки той же story остаются в списке.
- Где хранится решение:

  | | Story в плане | Story без плана |
  |---|---|---|
  | **Accept** | правка входит в основу, `plans/<Epic>.json`; отметка не нужна | отметка `accepted` в `answers.json`; `base.json` не меняется: Scoping сделан по старому тексту |
  | **Ignore** | отметка `ignored` в `plans/<Epic>.json` | отметка `ignored` в `answers.json` |

- Отметка — story, поле и отпечаток нового текста. Новая правка того же места показывается снова.
- У story без плана после «Accept» экран говорит, что ответы держатся на старом тексте и учтёт его «Research again». Он заменяет `base.json`, и отметки
  этой story уходят.
- Story берут в план позже: принятые правки входят в его основу, отметки `ignored` переходят в файл плана.
- После «New Ticket» изменение помечено «sent to the Orchestrator» и ждёт «Accept»; само в основу не входит.
- Ticket-ы, spec и статусы worfy не меняет (ADR-0002). Текст для Orchestrator-а проходит Masking его Session, а placeholder-ы этого Jira link-а
  берут значения из его таблицы, как у «Plan it».

### 3. Needs you

- Один Ask на Jira epic, а не на изменение: «PROJ-210: 3 changes in Jira». Он ведёт в вид Jira на этот epic и уходит, когда решено всё.
- Ask «PROJ-210 was closed in Jira»: Continue или Unlink. Continue запоминается до следующей смены состояния.
- Одна строка «Sign in to Jira» на Integration, а не на Jira epic. Ведёт ко входу.
- Во время Run-а Autopilot-а Run идёт до конца по принятому плану, вопрос ждёт в Needs you.
- Цель Ask-а — закрытый список видов: нужен `jira`. Нужны новые виды Ask-а. Глаголов пять (`Answer`, `Allow`, `Resume`, `Review`, `Accept`), новых не
  заводим: `Review` для изменений и закрытия, `Resume` для входа.
- **Linked machine старой версии** разбирает список Ask-ов закрытым enum-ом: незнакомый вид или цель сломали бы ей весь список. До
  Ticket-а 14 Ask-и вида Jira на Linked machine не отправляются.

### 4. Напоминание перед «Plan it»

«Plan it» показывает непросмотренные изменения выбранных story до старта. Он не запрещает продолжить.

## Чего здесь нет

- Строки в окне старта Autopilot-а — Ticket 11 той же Wave. Записи в Jira. Остановки Wave.

## Где в коде

- `src/main/jira/affected.ts` (новый)
- `src/shared/ipc/jira-changes.ts`, `src/renderer/jira/ChangesPart.tsx` (Ticket 06), `src/renderer/jira/ScopingPart.tsx` (Ticket-ы 05, 08, 09)
- `src/main/jira/store.ts`, `src/main/jira/plan.ts` (Ticket 08) — отметки и основа
- `src/shared/asks/asks.ts` — `ASK_VERBS`, `ASK_KINDS`, цель `view` `:87`, `asksOf`
- `src/main/asks/sources.ts`, `src/main/asks/hub.ts`, `src/main/asks/linked.ts`
- `src/renderer/project-panel/needs-you.ts`, `src/renderer/project-panel/needs-you-actions.ts`
- `test/unit/asks.test.ts`, `test/contract/asks-hub.test.ts`
- Read only: `src/renderer/project-panel/go-to-orchestrator.ts`, `src/main/jira/watch.ts` (Ticket 06)

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Contract test: изменённая story называет Ticket-ы своего плана и не называет Ticket-ы другого Epic-а с тем же ключом вне плана.
- [ ] Contract test: Accept меняет основу одного плана на одну правку; вторая правка той же story остаётся; Ignore не меняет основу и
      переживает перезапуск; новая правка после Ignore показана.
- [ ] Contract test story без плана: Accept и Ignore не меняют `base.json`; «Plan it» после них берёт в основу принятую правку и не берёт пропущенную.
- [ ] Contract test: New Ticket кладёт текст в поле ввода и ничего не отправляет; файлы Ticket-ов не изменены.
- [ ] Contract test: пять изменений одного Jira epic-а — один Ask; два Jira link-а без входа — один «Sign in to Jira»; решено всё — Ask-а нет.
- [ ] Contract test: клиент Linked machine не получает Ask-ов вида Jira, остальной список цел.
- [ ] Contract test: во время Run-а ничего не остановлено.
- [ ] Component test: кнопки, задетые Ticket-ы, напоминание перед «Plan it»; снимки в обеих темах посмотрены.
- [ ] Сценарий hub-а Ask-ов держит бюджет главного потока (ADR-0116).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
