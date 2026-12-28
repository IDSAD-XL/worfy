# 534: Дни и числа верны: Work track по часам окна, Limits после сброса, местная дата

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «numbers», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Work track проекта на машине в другом часовом поясе показывает весь день, неделю и месяц. После сброса Limits полоса не показывает старые 96 % как текущие. Дата готового Ticket — местная.

## Что делаем

1. **[med] Конец периода и дни считает чужой пояс** (`src/renderer/work-track/store.ts`, `periodOf`; `src/shared/work-track/lanes.ts:106`, `:112`; `src/main/work-track/service.ts:314`, `:450`, `:509`, `:566`; `src/shared/work-track/summary.ts:86`;
   `src/main/usage/ledger-view.ts:216`; `src/main/usage/service.ts:342`; `src/renderer/work-track/MonthGrid.tsx:18`, `:22`). Окно передаёт свой пояс (IANA), Machine считает по нему конец и дни, перевод часов в обоих поясах учтён.
   Старая сборка на любой из сторон — как сейчас; незнакомый пояс не роняет ответ.
2. **[low] Полоса Limits после `resetsAt`** (`src/shared/agent/limits.ts:400`, `:451`): прошедший сброс — доля неизвестна, как её уже понимают budget и `limits-gate`; красного нет. Для Claude и Codex.
3. **[low] Местная дата в Epic overview** (`src/renderer/epic-overview/TicketsTab.tsx:228`, `EpicOverview.tsx:197`).
4. **[low] Округление на границе** (`src/renderer/session/format.ts:64`, `:93`; `src/renderer/work-track/store.ts:329`; `src/renderer/assistant/AssistantPanel.tsx:445`; `src/renderer/canvas/overlays/TrashPopover.tsx:25`): одна функция на число токенов и одна на время.
5. **Подозрения, проверить:** `mergeLimits` принимает более поздний файл с уже кончившимся окном; часы Linked machine, которые отличаются (`src/renderer/claude-home/subagents.ts:408`, `src/renderer/agent-turn/SequenceView.tsx:314`); время ожидания Limits по
   поясу Machine (`src/main/assistant/actions/limits-waits.ts:167`); доля Assistant за неделю (`src/shared/assistant/budget.ts`).

## Готово, когда

- [ ] Пункт 1: test на пары поясов, на день перевода часов, на месяц (31 день из 31) и на старую сборку с каждой стороны; красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/work-track-time-zone.test.tsx test/contract/work-track-service.test.ts test/unit/work-track-panel.test.tsx` exit 0 · mac - · d2eb28c7af91e3b33460508b96d0655522af5004
  - evidence: review pass · PR #3609 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Пункты 2–4: test, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits.test.ts test/unit/epic-overview-tickets.test.tsx test/unit/numbers-at-the-edge.test.tsx test/unit/trash-popover.test.tsx test/unit/assistant-panel.test.tsx` exit 0 · mac - · d2eb28c7af91e3b33460508b96d0655522af5004
  - evidence: review pass · PR #3609 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-usage-ledger.test.ts` exit 0 · mac - · d2eb28c7af91e3b33460508b96d0655522af5004
  - evidence: review pass · PR #3609 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/work-track/`, `src/main/work-track/`, `src/renderer/work-track/`, `src/shared/agent/limits.ts`, `src/renderer/epic-overview/`

## Итог

Work track показывает весь день, неделю и месяц того, кто смотрит, и тогда, когда Machine стоит в другом поясе. После сброса полоса Limits говорит `unknown`. Дата готового Ticket — местная.

### 1. Пояс окна в периоде

- `Period` получил поле `timeZone` (IANA), необязательное. Окно всегда его передаёт: Work track, chip-ы Limits на Canvas, Limits в Span panel. Machine считает по нему конец периода и его дни (`periodBounds`, `periodDays` в `src/shared/work-track/lanes.ts`), остальные места из пункта 1 спрашивают эти две функции и сами не менялись.
- **Старая сборка с любой стороны:** нет поля — каждая сторона считает по своему поясу, как раньше. Незнакомый пояс — то же самое, ответ не падает: schema принимает любую строку.
- **Перевод часов** считают функции `offsetAt` и `momentOfWall` расписаний, третьей копии нет. Проверены 56 пар поясов (среди них перевод ровно в полночь в Гаване и на полчаса на Лорд-Хау) на 14 периодах.
- То, что хранится по периоду (слежение, медленные источники, ответы GitHub), различает пояса: у двух окон Day может начаться в один момент и кончиться в разные. Цена: окна в разных поясах читают GitHub каждое за себя.
- Span panel собирала период заново из вида и начала и теряла пояс. Это нашёл test, исправлено.

### 2. Полоса после сброса

`resetsAt` прошёл — доля, статус и время сброса неизвестны: `unknown`, без цвета, у Claude и у Codex. Граница та же, что у budget и `limits-gate`: сам момент сброса уже «после». Правка только в `limitBars` и `vendorLimitBars`. Два e2e (`limits.spec.ts`, `codex-hooks-step.spec.ts`) играли fixture с временем сброса, которое уже прошло; теперь оно впереди.

### 3. Местная дата

Одна функция `localDate` на Epic overview (две даты) и на настройки Project, где такая уже была.

### 4. Округление

- **Токены:** `src/shared/usage/tokens-text.ts`, единица выбирается после округления. `tokensShort` — целые тысячи (`12K`), `tokensFine` — с десятой (`84.2K`). Assistant (панель и Settings) теперь пишет `25.8K`, как остальные экраны, а не `25.8k`, и знает миллионы.
- **Время:** `timeAgo` на корзину и на плитку результата считает прошедшие целые единицы: 90 минут — `1 h ago`, раньше корзина писала `2 h ago`. `formatDuration` пишет минуту вместо `60.0 s`.
- **Не тронуто:** `tokensText` в `src/renderer/session/cache-lines.ts` (на границе верна) и `src/renderer/integrations/cost.ts` (`~9k`, миллионов не знает; описания tools до миллиона не доходят).

### 5. Подозрения

- **`mergeLimits` — подтверждено, не исправлено.** Ticket 528 закрыл только отказанное окно. Обычное окно по-прежнему заменяет более поздний файл status line, даже если его сброс уже прошёл: `82 %, сброс 15:00` становится `12 %, сброс 10:00`. После пункта 2 полоса скажет `unknown`, но budget и `limits-gate` понимают прошедший сброс как «можно», и Autopilot мог бы пройти мимо порога до следующих данных. Нужна проверка в `mergeLimits`: не брать новость, чей сброс не позже её самой, если известный сброс позже. Функция была за Ticket-ом 528, он закрыт, поэтому нужен новый Ticket. Не доказано, что Claude Code в самом деле перерисовывает старые числа без нового ответа.
- **Часы Linked machine — подтверждено чтением, не исправлено.** Поправки на разницу часов в Link нет; время Subagent-а и Sequence view ошибается на эту разницу, ниже нуля не уходит. Нужно новое сообщение протокола с измеренной разницей.
- **Ожидание Limits по поясу Machine — подтверждено чтением, не исправлено.** Main пишет время в текст: `limits-waits.ts`, `orchestrator-continue.ts`, `no-answer.ts` Assistant-а и `command-request.ts` Terminal AI. Чтобы окно показало своё, main должен отдавать момент, а не слова.
- **Доля Assistant за неделю — подтверждено и исправлено.** Источники называют сброс одного окна с разницей в минуты, а начало сравнивалось точно, и оценка ledger-а терялась. Теперь допуск тот же, что у окон Limits (час).

### Проверено

Время проверено в поясах UTC, America/New_York и Asia/Kolkata и в поясе Mac-а. В New York были красными два старых test-а Work track: они считали неделю в 168 часов, а в ту неделю там переводят часы; исправлены. 22 своих mutant-а: 19 красные сразу, для трёх (ключи по поясу) дописаны test-ы. Не проверены: e2e, окно приложения, настоящий Link между двумя поясами, Windows, gate целиком.
