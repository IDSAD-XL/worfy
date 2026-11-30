# Limits ledger

> Перевод [английской версии](../limits-ledger.md), commit `same-pr`.

Limits ledger (учёт Limits) отвечает, куда ушли Limits недели. Он берёт каждый ответ модели на этой Machine с его
token-ами, сводит их по Session, роли, Ticket-у, раунду, модели и Vendor-у, находит ответы, потерявшие prompt cache, и
переводит token-ы в оценку доли 7-дневного окна Limits, которую они заняли. Считает он, когда экран спрашивает, и ничего
не хранит. Экраны, которые его показывают, описаны на своих страницах; эта страница говорит, что учёт считает, как и что
он оставляет в стороне. Само окно Limits — в [Transcripts and usage](transcripts-and-usage.md), раздел Limits. Если
термины незнакомы, начните с [Concepts](concepts.md).

## Limits ledger

### Behaviour

#### Где он виден

| Где | Что показывает | Страница |
|---|---|---|
| Run history | Блок **Where the Limits went** под сводкой: оценка run-а рядом с фактом журнала, **Not counted (journal − estimate)**, вкладки Tickets, Roles, Rounds, Models и Cache losses | [Flight Recorder](flight-recorder.md) |
| Work track | **Limits by Epic** рядом с Hours by Epic и итог периода с потерями cache; щелчок открывает Where the Limits went за период, с вкладкой Vendors; в панели Span-а — Tokens, Read from cache и Share of the week | [Work track](work-track.md) |
| Canvas | Chip вида `≈3% · 91% cached` на карточке Ticket-а и на Node Session; Node Orchestrator-а показывает chip там, где были доллары | [Transcripts and usage](transcripts-and-usage.md), «The share of the week on the Canvas» |
| Session view | Поле шапки **Week**: доля недели этой Session на месте Cost | [Sessions](sessions.md) |
| Перед потерей cache | Список моделей, строка над полем ввода и отсчёт Auto-continue говорят, что следующий запрос прочитает заново; строка Orchestrator-а предлагает «New Orchestrator Session» с тем, что прочитает новый старт | [Sessions](sessions.md), «Lines before a cache loss» |
| Assistant | Его раздел и Settings → Assistant берут долю 7-дневного окна из учёта, пока у учёта есть оценка | [Assistant](assistant.md) |
| Командная строка | `node scripts/agent-cost.mjs --calibrate` печатает калибровку: `U`, начало окна, `W` по источникам, `k` и его разброс | `scripts/agent-cost.mjs` |

#### Единица

Каждая доля — оценка доли недели со знаком `≈`, рядом token-ы. Заголовок называет долю окна, от которой посчитана
оценка: `estimate from tokens at this window's rate (week at 58%)`. Доллары API — только в tooltip-ах, с пометкой
`API-equivalent` (`$25.00 API-equivalent`): это единица веса учёта, а не цена подписки.

Оценки нет, пока неизвестны доля окна или время его сброса или доля прочитана вне своего окна (после сброса), пока неделя
занята меньше чем на 5 % и пока ни один ответ этой Machine с начала окна ничего не весит. Тогда экраны показывают token-ы и `not enough data yet` и говорят почему, например
`the week is at 2%`. Обычно так выглядят первые часы после сброса окна.

#### Срезы

- **Tickets.** Строка на Ticket. Orchestrator — строка своего Epic-а, `Orchestrator · <epic>`, и его вес никогда не
  делится между Ticket-ами Wave. Ответ, который учёт не может отнести к Ticket-у, идёт в **No Ticket**: чужой Ticket
  перенёс бы вес между Ticket-ами, а **No Ticket** только показывает, что ответ не размещён.
- **Roles.** Orchestrator, Other Session, Implementer, Verifier (проверка отчёта implementer-а, `verify-<NN>`), Reviewer
  (остальные reviewer-ы и sceptic-и), Scout, Assistant, Other Subagent. Ниже — подсказка про Eco mode со ссылкой
  **Modes** на меню Modes Orchestrator-а.
- **Rounds.** First pass, `Rework · <cause>` и Not by round. Orchestrator по раундам не делится.
- **Models**, а в Work track ещё **Vendors**.
- **Cache losses** — ниже.

Остальные Project-ы этой Machine — одна строка в каждом срезе, **Other Projects on this Machine**, без их имён, Session-ов
и моделей. Каждый срез сходится с итогом.

#### Потери cache

Потеря cache — ответ, не первый в своём разговоре, который записал в prompt cache больше половины своего контекста:
cache, накопленный разговором, пропал, и ответ заплатил за запись заново. Каждая Session и каждый Subagent — отдельный
разговор. У потери первая подходящая причина, в таком порядке:

| Причина на экране | Когда |
|---|---|
| `compaction` | Разговор сжали прямо перед ответом |
| `model switch` | Ответ перед ним шёл на другой модели |
| `after a Limits wait` | Между двумя ответами был отказ Limits или, в run-е, пауза покрывает ожидание Limits этого run-а |
| `pause > cache life` | Пауза пережила cache, куда шла последняя запись: 5 минут, или час, если запись шла только в 1-часовой cache |
| `tools changed` | Tools Session сменились за паузу. Учёт пока не читает смену tools, поэтому сейчас ни одна потеря эту причину не получает |
| `unknown` | Ничего из перечисленного |

Цена потери — заново записанные token-ы по весу записи в cache минус вес чтения: столько бы не ушло, будь cache жив.
Вкладка показывает каждую причину с числом потерь, заново записанными token-ами и их долей недели.

#### Codex

Работа Codex показывает token-ы и долю контекста, прочитанную из cache, рядом с Claude Code, но никогда — долю недели и
доллары: её ответы ничего не весят в окне Claude. Строка работы Codex в Work track показывает `—` вместо доли, run на
Codex в Run history показывает свои token-ы без доли и без `Not counted`, а Session на Codex не получает строк перед
потерей cache. Учёт считает только ответы Codex в ходах, которые worfy вёл, пока был открыт: Codex хранит суммы по thread-у
без времени каждого ответа, а их в период не положить.

#### Что не посчитано

Учёт читает транскрипты этой Machine и usage Assistant-а, поэтому не видит:

- работу на других Machine, включая Linked machine;
- claude.ai;
- Live summary и Terminal AI: они идут без транскрипта;
- ответ, у строки которого в транскрипте нет счётчиков token-ов.

Разницу называет Run history: **Not counted (journal − estimate)** — факт доли из журнала run-а минус оценка. Она может
быть отрицательной, если оценка выше. Оценка — от общего 7-дневного окна; окна по отдельным моделям не оцениваются.

#### Что он никогда не читает и не хранит

- **Никакого текста.** От каждого ответа readers оставляют его id, модель и числа счётчиков token-ов. Текст хода до учёта
  не доходит.
- **Никаких имён других Project-ов.** От других папок Claude home дальше идут только время, модель, Session и счётчики
  каждого ответа. Имена их папок и рабочие каталоги reader не покидают, а файл, который reader не может открыть,
  пропускается без пути.
- **Ничего не пишется.** Учёт считается, когда экран спрашивает, и живёт в памяти вместе с кэшами readers
  ([ADR-0092](../../adr/0092-run-history.md), [ADR-0005](../../adr/0005-worfy-own-state-inventory.md)). Прошлые калибровки не
  хранятся, поэтому период раньше начала окна считается по ставке этого окна.

### How it works

**Ответ считается один раз.** Ответ, записанный несколькими строками или и в транскрипте Subagent-а, и в транскрипте
основной Session, считается один раз по id сообщения: самое раннее время и наибольшее значение каждого счётчика. Строка
`<synthetic>` — не вызов модели, она пропускается. Записи в 5-минутный и 1-часовой cache не смешиваются: весят они
по-разному.

**Вес.** Вес ответа — его token-ы по ценам API для его модели, вдвое больше в fast mode. Подписка свои веса не
публикует, их заменяют отношения цен API. Единица — доллар API, та же, что `total_cost_usd` в Agent SDK и `costUsd`
Assistant-а.

**Калибровка по текущему окну.** worfy знает только долю всего 7-дневного окна, `U`, целым процентом, и никогда — долю
одного ответа. Поэтому:

- окно начинается во время сброса минус 7 дней;
- `W` — вес всех ответов Claude этой Machine от начала окна до момента, когда прочитана `U`: этого Project-а, других
  папок и вызовов Assistant-а;
- `k = U / W` — доля окна на доллар API, а доля среза — `k`, умноженный на его вес;
- разброс — от округления `U` до целого процента: `(U ± 0,5 пункта) / W`.

Например, при неделе на 30 % и `W` в $600 `k` — 0,05 % недели на доллар API, и Ticket весом $40 занял ≈2 % (от 1,97 % до
2,03 %). Ниже 5 пунктов одно округление ошибается больше чем на 10 %, поэтому оценки нет. У Codex веса нет, он не входит
ни в `W`, ни в какую долю.

**Куда идёт ответ.** Побеждает первое, что держит его по Session и времени: работа агента или ход Orchestrator-а в run-е
Autopilot-а; потом Subagent или ход Work track, чей Ticket — первый вверх по цепочке родителей; потом Binding его Session
или Subagent-а на Canvas. Иначе — **No Ticket**.

**Раунды.** В run-е попытка 1 Ticket-а — первый проход, попытка 2 и дальше — доработка. Её причина — слово самого run-а
(`narrow-round`, `ticket-continued`, `session-error`), иначе исход повторённой попытки (`rejected`, `stopped`,
`failed`), иначе `retry`. Вне run-а implementer Ticket-а — доработка, `rejected`, если Subagent того же Ticket-а кончился с REJECTED до
его начала. Остальные роли вне run-а — Not by round.

**После ожидания Limits в run-е.** Журнал run-а отмечает ожидание Limits и продолжение. Потеря считается «после ожидания
Limits» только в разговоре Session, которая вела одну из Wave этого run-а; Session, которую пользователь вёл руками в ту же
паузу, считается паузой.

**Перед потерей cache.** Строки в Session view берут из учёта `k` и последний ответ Session и считают в окне: `k`, умноженный
на весь контекст по весу записи в cache той модели, которая его прочитает (после смены — новой). Это полная перезапись
контекста, в отличие от цены потери, где считается только запись минус чтение. Новый старт
Orchestrator-а — контекст первого ответа последней Session Orchestrator-а, иначе последней Session Project-а.

**Не Epic forecast.** Epic forecast из [Run planning](run-planning.md) оценивает долю ещё не начатых Wave по росту доли
недели за прошлые Wave. Учёт — другая калибровка, уже сделанной работы, и прогноз ею не пользуется.

### Implementation

#### Модули

| Путь | Что в нём |
|---|---|
| `src/shared/usage/response.mjs`, `src/shared/usage/response.d.mts` | Правило ответа: один на id сообщения, счётчики, контекст, перезапись, цены API и вес. Plain JavaScript, общий с `scripts/agent-cost.mjs`. |
| `src/shared/usage/share-estimate.mjs`, `src/shared/usage/share-estimate.d.mts` | Калибровка: `estimateShare` (`k`, его разброс или причина, почему её нет), `shareOf`, порог 5 пунктов. Plain JavaScript. |
| `src/shared/usage/ledger.ts` | `buildLedger`: куда идёт ответ, роли и раунды, срезы и итог. Чистый. |
| `src/shared/usage/cache-loss.ts` | Потери cache с причиной и ценой, жизнь cache, оценки перечитывания и нового старта. Чистый. |
| `src/main/usage/transcript-responses.ts` | Что readers оставляют от ответа: id, модель и счётчики, отметки compaction и отказа Limits, без текста. |
| `src/main/usage/other-projects.ts` | Ответы других папок Claude home: только числа, без имён. |
| `src/main/usage/live.ts` | Ответы Codex, которые worfy видел вживую, в памяти 8 дней. |
| `src/main/usage/service.ts` | `LedgerService`: источники, scope-ы (период, run, Ticket, Session), калибровка и данные строк перед потерей cache. |
| `src/shared/ipc/ledger.ts`, `src/main/ipc/ledger.ts` | Каналы `ledger.read` и `ledger.cache` и форма их ответов. |
| `src/renderer/flight-recorder/LimitsBlock.tsx` | Where the Limits went в Run history. |
| `src/renderer/work-track/SummaryRow.tsx`, `src/renderer/work-track/LimitsPanel.tsx`, `src/renderer/work-track/SpanPanel.tsx` | Limits by Epic, панель периода и Limits Span-а в Work track. |
| `src/renderer/session/cache-lines.ts`, `src/renderer/session/CacheLine.tsx` | Строки перед потерей cache. |
| `scripts/agent-cost.mjs` | Отчёт по транскриптам папки и `--calibrate`. |

Chip на Canvas (`src/renderer/canvas/badges/limits-share.ts`, `src/renderer/canvas/badges/LimitsShare.tsx`), поле Week и
доля Assistant-а по учёту (`src/main/usage/last-calibration.ts`) описаны со своими модулями на своих страницах.

#### Поток данных

1. Экран спрашивает `ledger.read` для scope-а: период Work track, run, Ticket в периоде или Session в периоде.
2. Service собирает источники, все с этой Machine и все только на чтение: транскрипты Project-а с фактами Work track, в
   которые они попадают, журналы run-ов с их транскриптами, Binding-и на Canvas, другие папки Claude home с начала окна,
   живые ответы Codex, `usage.json` Assistant-а и 7-дневное окно из `limits.json`.
3. `buildLedger` строит срезы, `cacheLosses` — потери каждого разговора, `estimateShare` — калибровку. Ответ несёт
   срезы, потери по причинам, калибровку или причину, почему её нет, и долю итога; для run-а — ещё факт доли из журнала
   и Not counted.
4. Окно считает долю каждой строки как `k`, умноженный на её вес.
5. `ledger.cache` даёт строкам Session `k`, последний ответ Session и то, что прочитает новый старт. Они спрашивают снова
   после каждого ответа.

Run history читает учёт, когда run открывается, и ещё раз, когда он останавливается на экране; Work track — когда
загружается период.

#### Test-ы

| Test | Что покрывает |
|---|---|
| `test/unit/usage-response.test.ts` | Один ответ один раз во всех файлах, `<synthetic>` пропущен, записи 5 минут и 1 часа раздельно. |
| `test/unit/usage-share-estimate.test.ts` | `k = U / W`, разброс, нет оценки ниже 5 пунктов, без окна или при `W` = 0, ответы до начала окна не считаются. |
| `test/unit/usage-ledger.test.ts` | Orchestrator — строка Epic-а, роль Assistant, раунды, No Ticket, Other Projects. |
| `test/unit/usage-cache-loss.test.ts` | Каждая причина, их порядок, цена, оценки перечитывания и нового старта. |
| `test/unit/agent-cost.test.ts` | Отчёт script-а не изменился, и `--calibrate`. |
| `test/contract/work-track-transcripts.test.ts`, `test/contract/flight-recorder-transcripts.test.ts`, `test/contract/usage-other-projects.test.ts` | Счётчики и отметки доходят до учёта; текст и имена других Project-ов — нет. |
| `test/contract/codex-usage.test.ts` | Живые счётчики Codex и его история по thread-у. |
| `test/contract/usage-service.test.ts` | Scope-ы, источники, калибровка, ожидание Limits в run-е, канал строк. |
| `test/contract/sdk-compat.test.ts` | Поля hook-ов SDK, которые читают строки. |
| `test/unit/flight-recorder-view.test.tsx`, `test/unit/work-track-panel.test.tsx` | Блоки Run history и Work track, с оценкой и без, и Codex. |
| `test/unit/pickers-captions.test.tsx`, `test/unit/message-input-cache-line.test.tsx`, `test/unit/continue-countdown.test.tsx`, `test/unit/claude-cache-hooks.test.ts` | Строки перед потерей cache и hook-и за ними. |
| `test/e2e/flight-recorder.spec.ts`, `test/e2e/work-track.spec.ts`, `test/e2e/context-meter.spec.ts` | Собранное приложение с fixture-транскриптами и `limits.json`: блок Run history, Limits by Epic и его панель, строка в списке моделей. |
