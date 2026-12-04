# 06 — Сводка Epic-а в шапке Epic frame: возвраты по Ticket-ам Epic-а, самые частые первыми

Type: task
Status: done 2026-12-04T23:45Z
PR: #2638
Branch: worfy-ticket-path/06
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-returns-action.test.tsx test/unit/epic-returns.test.ts` exit 0 · mac - · f33efe1e5726d3cc7d2b2e36cb9b8168f0ed8019
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-returns-action.test.tsx test/unit/epic-returns.test.ts` exit 0 (review round 1) · mac - · 09989f150e32cbf50bb4abe4ea1b4ee9b8b32f0b
  - evidence: review pass · PR #2638 · - - · 0cda18741a90f5d9045043792c8cc592a64c1c7f
- [ ] Contract test на fake `gh`: сводка читает только по нажатию; число вызовов на Epic из 28 Ticket-ов не больше 84.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-returns.test.ts` exit 0 · mac - · f33efe1e5726d3cc7d2b2e36cb9b8168f0ed8019
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-returns.test.ts` exit 0 (review round 1) · mac - · 09989f150e32cbf50bb4abe4ea1b4ee9b8b32f0b
  - evidence: review pass · PR #2638 · - - · 0cda18741a90f5d9045043792c8cc592a64c1c7f
- [ ] axe без нарушений; действие открывается с клавиатуры.
  - evidence: review pass · PR #2638 · - - · 0cda18741a90f5d9045043792c8cc592a64c1c7f
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47445722457/job/145444739861 · ci - · 0cda18741a90f5d9045043792c8cc592a64c1c7f

## Итог

Действие «Returns» в шапке Epic frame (`src/renderer/canvas/actions/EpicReturns.tsx`, `order = 47`, `EpicReturns.tsx:14`:
справа от «N sessions» с order 40 и «Code story» с order 45). Слот действий собирает его сам, `EpicFrameNode.tsx` не
менялся. Нажатие открывает popover kit-а «Returns · <epic>»:

- Чтение — только при открытии: `invoke('epicReturns.read', …)` (`EpicReturns.tsx:87`). Пока main читает, на месте
  сводки строка `role="status"` «Reading the paths of N Tickets…». Каждое открытие спрашивает main заново; ответ
  прежнего открытия не показывается (`EpicReturns.tsx:88`).
- Вид — вариант A прототипа: строка на пару «откуда → куда», полоса по счёту, `×N`, под ней причины со счётом и
  номера Ticket-ов (`05×2`). Самые частые первыми (`epic-returns.ts:46`). Возвраты «new commit · reason unknown» (и
  `reason unknown` из Run) в пары не входят: одна отдельная строка «New commit · reason unknown ×N» со своими парами и
  Ticket-ами (`isUnknown`, `src/shared/flight-recorder/epic-returns.ts:36`). Ticket-ы, чей путь не прочитан, и
  источники, которые не ответили, перечислены под списком.
- Подсчёт — чистая функция `epicReturns` (`src/shared/flight-recorder/epic-returns.ts:74`) над `returns` путей модели
  Ticket-а 01. Без вызовов модели; ничего не пишется.

Main:

- Канал `epicReturns.read` (`src/shared/ipc/epic-returns.ts:44`), `project` и `read`, как каналы `ticketPath`:
  Linked machine с доступом на чтение спрашивает так же. Обработчик — `src/main/ipc/epic-returns.ts`, сводка считается
  при каждом вызове (`summaryOf`, `epic-returns.ts:13`), не хранится.
- `TicketPathReader.readEpic` (`src/main/flight-recorder/ticket-path-reader.ts:205`). Пути, которые reader уже держит
  (или читает), берутся как есть. Остальные читаются по одному и остаются в памяти, как любой путь по запросу. Profile
  читается один раз на сводку (`ticket-path-reader.ts:413`), GitHub — одним поиском на все ветки Epic-а
  (`prefix: \`${epic}/\``, `ticket-path-reader.ts:217`; использование — `ticket-path-reader.ts:421`). Ticket-ы Epic-а —
  по точному имени (`ref.epic === epic`, `ticket-path-reader.ts:207`). Общий ответ поиска получают только Ticket-ы,
  непрочитанные в начале (`ticket-path-reader.ts:227`): путь, который опрос забыл или который устарел (`failed` старше
  5 минут), пока шёл цикл, читается по своей ветке (review round 1).
- `GithubReader.read` получил параметр `prefix` (`src/main/flight-recorder/github.ts`): PR-ы веток под префиксом
  берутся из одного `gh pr list --state all --search head:<epic>/ --limit 100` (`github.ts:134`), дальше — запуски CI
  каждой ветки с PR-ом. Поиск GitHub ловит и чужие ветки по словам имени — берутся только точные ветки Ticket-ов.
  Ветка вне префикса (`Branch:` с другим именем) ищется по-старому, `--head` (`github.ts:144`). Полная страница
  поиска (100 PR-ов) могла что-то потерять — тогда каждая ветка ищется отдельно (`github.ts:135`).

Число вызовов `gh` на Epic из 28 Ticket-ов, все с PR-ом: до — 56 (по 2 на Ticket через `read`), после — 29 (1 поиск +
28 `run list`); в contract test-е (24 с PR-ом, 4 в Queued) — 25. При полной странице поиска — 1 + 28 + 28 = 57. Бюджет
spec-а — 84. Поиск `head:<prefix>` проверен один раз на настоящем GitHub (read-only): `head:worfy-ticket-path/` отдал
PR-ы веток 01, 02, 03 этого Epic-а и не отдал `fix/ticket-path-unknown-cause`.

Выбор, где Ticket молчит:

- Название действия — «Returns», как в прототипе.
- «Причина неизвестна» — одна строка на Epic, в пары она не входит; её пары и Ticket-ы названы в той же строке.
  Прототип показывал такие возвраты отдельными парами; владелец (вопрос 2) сказал «отдельной строкой».
- Сводка читает и Ticket-ы в Queued: у них нет PR-а, поиск их покрывает без лишних вызовов.
- Сводка спрашивает main при каждом открытии; повторное открытие дешёвое — пути держит reader.
- Канал вынесен в свой файл `src/shared/ipc/epic-returns.ts`, а не в `src/shared/ipc/ticket-path.ts`: бриф Orchestrator-а
  просил не трогать этот файл до merge #2636.

Review round 1 (REJECTED, три пункта):

- Ticket, чей путь опрос забыл (или чей `failed` устарел), пока сводка читала, раньше читался против ответа поиска без
  его ветки и оставался в памяти путём без PR-а. Теперь общий ответ — только для Ticket-ов, непрочитанных в начале.
  Два contract test-а (`test/contract/epic-returns.test.ts`) до исправления — exit 1, после — exit 0.
- Contract test с Epic-ом `ep2`: сводка `ep` его Ticket-ов не берёт (мутант `startsWith` — красный).
- Unit test: возврат с `cause.kind: 'unknown'` — в строке «причина неизвестна», не в парах (мутант без `'unknown'` —
  красный).
- Low-замечания ревью оставлены: `summaryOf` с непрочитанным Ticket-ом и ветки «Profile не прочитан», «gh не ответил»
  в `readEpic` без test-ов; ответ «GitHub did not answer» держится в памяти до опроса; повторное открытие во время
  чтения запускает второй поиск (до 57 вызовов, в пределах 84); `isUnknown` и `tally` повторяют `ticket-path.ts`.
- Индекс поиска GitHub может отставать на минуты: PR, открытый только что, поиск может не найти. Такой Ticket в
  сводке будет без PR-а, пока его путь не перечитает опрос или `ticketPath.get`. Отдельной проверки нет.

Файлы вне «Где в коде»: `src/main/flight-recorder/github.ts` (вызовы `gh` пути живут здесь, а не в
`src/main/github/prs.ts`, который назван в Ticket-е), `src/main/flight-recorder/ticket-path-reader.ts`,
`src/main/ipc/epic-returns.ts`, `src/shared/ipc/epic-returns.ts`, `src/shared/flight-recorder/epic-returns.ts`,
`src/renderer/canvas/actions/epic-returns.css`, `test/unit/link-access.test.ts` (канал в `READ_CALLS`).
`EpicFrameNode.tsx` и `prs.ts` не менялись.

Чего здесь нет:

- axe и открытие с клавиатуры в собранном приложении — e2e `test/e2e/epic-returns.spec.ts`, локально не запускался
  (бриф: без локального e2e), идёт в CI. Component test проверяет, что действие — обычный `<button>` в порядке Tab, с
  именем и `aria-expanded`, а popup назван.
- `pnpm test` целиком локально не запускался; запущены все unit и contract test-ы затронутых модулей.
- Feature pages не менялись: сводку Epic-а в `docs/features/epic-frames.md` и ru описывает Ticket 07.
