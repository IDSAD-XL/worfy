# 05: Readers Claude: числа ответов без текста

Type: task
Status: done 2026-11-30T10:25Z
PR: #2430
Branch: worfy-limits-ledger/05
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 05; «Решения по реализации» («Readers оставляют числа и отметки, текст —
нет», «Транскрипты других папок — только числа», «Хранение и приватность»); «Решения по test-ам», Seam 2; «Риски»
(«Чтение транскриптов дорого», «Формат транскрипта меняется»); «Вопросы владельцу», Q7; «Волны», Wave 2

Кто: агент. Глубина ревью — `high`: Ticket трогает правило «Только названия» (решение владельца,
`.scratch/worfy-work-track/spec.md:62`); reviewer проверяет, что ни одна строка текста хода не доходит до записей.

Платформенный PR (ADR-0056, пункт 2): проход по папкам транскриптов `~/.claude/projects` всех Project-ов — пути ОС;
до merge нужен Windows verdict.

## Что происходит

- Reader Work track оставляет от ответа `kept.message = { role, content }` (`src/main/work-track/transcripts.ts:195`,
  `NamesOnly.record`, `:157-200`), reader Flight Recorder — то же (`src/main/flight-recorder/transcripts.ts:196`, поля
  `KEPT_FIELDS`, `:128`, `:165`). `message.id`, `message.model` и `message.usage` отбрасываются.
- Отказ Limits в транскрипте — ответ `<synthetic>` с текстом отказа (fixture
  `test/fixtures/agent-scripts/autopilot-limits-weekly.jsonl`); `isLimitsMessage` узнаёт текст
  (`src/shared/autopilot/resume-at.ts:155`).
- Readers читают только папки этого Project-а; транскриптов других папок worfy не читает.

## Что строить

- Оба reader-а оставляют от `message` ещё `id`, `model` и числовые поля `usage` (включая `cache_creation` 5m и 1h и
  `speed`). Текст по-прежнему не проходит.
- Reader ставит отметки `UsageRecord` сам и отбрасывает то, по чему их узнал:
  - `compacted` — перед ответом строка `isCompactSummary`;
  - `limitsRefused` — ответ `<synthetic>`, чей текст `isLimitsMessage`; сам текст дальше не идёт, как вердикт у
    `verdictOf` (`src/main/work-track/transcripts.ts:127`).
- Reader отдаёт список `UsageRecord` рядом с фактами, не внутри них. `TranscriptCache`
  (`src/main/work-track/transcripts.ts:261`) держит и этот список.
- Проход по другим папкам `~/.claude/projects` (решение владельца 2026-11-28, Q7 (а)): только строки ответов, только время, модель, Session и счётчики;
  файлы, изменённые до начала окна или периода, пропускаются по времени изменения. Имя папки и `cwd` из него не выходят.
- Ответ без полей `usage` — в «Not counted», не ноль.

## Где в коде

- `src/main/work-track/transcripts.ts` — `NamesOnly`, `TranscriptCache`
- `src/main/flight-recorder/transcripts.ts` — `KEPT_FIELDS`, фильтр `message`
- `src/main/usage/other-projects.ts` (новый, имя — предложение) — проход по чужим папкам
- Путь `~/.claude/projects` — тот же, что у reader-ов: `claudeHome` (`src/main/storage/paths.ts:50`; `src/main/flight-recorder/transcripts.ts:413`,
  `src/main/work-track/transcripts.ts:471`), не новый
- `test/contract/work-track-transcripts.test.ts`, `test/contract/flight-recorder-transcripts.test.ts`
- `test/fixtures/` — fixture-транскрипты с `usage`, `<synthetic>`-отказом и compact summary, без домашних путей

## Test-ы

- Contract test-ы обоих reader-ов: числа `usage`, `id`, `model` и обе отметки доходят до `UsageRecord`; текст ходов,
  текст отказа и `cwd` чужих папок — нет (test ищет известную строку текста fixture-а в выходе и не находит её).
- Contract test прохода по чужим папкам: только числа, файл старше начала окна пропущен.
- Contract test-ы readers идут и на Windows runner-е (пути транскриптов).
- Сначала падающий test: красный на старом reader-е, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] Readers Work track и Flight Recorder отдают `UsageRecord` с `id`, `model`, числами `usage` и отметками
      `compacted` и `limitsRefused`; текст ходов не проходит (contract test-ы).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-transcripts.test.ts test/contract/flight-recorder-transcripts.test.ts` exit 0 · mac - · 99e31100e
  - evidence: review pass · PR #2430 · - - · f14c5a1a54e9d154dcd80c838916485125737cc2
- [ ] Проход по другим папкам отдаёт только числа, время, модель и Session; имён папок нет (contract test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/usage-other-projects.test.ts` exit 0 · mac - · 99e31100e
  - evidence: review pass · PR #2430 · - - · f14c5a1a54e9d154dcd80c838916485125737cc2
- [ ] Contract test-ы readers зелёные на Windows runner-е.
  - evidence: review pass · PR #2430 · - - · f14c5a1a54e9d154dcd80c838916485125737cc2
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR; Windows verdict — в «Итог».
  - evidence: gate pass · `gate fast` exit 0 · mac - · 99e31100e
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46396712186/job/141778334455 · ci - · f14c5a1a54e9d154dcd80c838916485125737cc2

## Итог

- **Общая часть readers.** `src/main/usage/transcript-responses.ts`: `responseFields` оставляет от `message` только
  `id`, `model` и числа `usage` (числовые поля, числа `cache_creation` 5m/1h и `speed` одним словом; строки вроде
  `service_tier` и вложенные объекты отбрасываются); `isLimitsRefusal` — ответ `<synthetic>`, чей текст
  `isLimitsMessage`, кроме ошибки API (`API Error:` в начале или «not your usage limit» — 429 сервера, worfy-retry 01);
  `ResponseList` собирает записи одного файла по правилу `responseOf` Ticket-а 01 (копии одного `id` сливает
  `mergeById`), ставит `compacted` первому настоящему ответу после строки `isCompactSummary` — отказ между ними отметку
  не забирает, потери cache отказы пропускают (`src/shared/usage/cache-loss.ts`), — а запись отказа (`<synthetic>`,
  без token-ов, `limitsRefused: true`) строит сам — `responseOf` такой ответ пропускает. Ответ без `usage` записи не
  даёт: он остаётся в «Not counted» (журнал минус оценка), а не считается нулём. `oneList` сливает списки файлов в один
  по `id` (на копиях: списки живут в кэше) и сортирует по времени.
- **Work track.** `NamesOnly` кладёт в `kept.message` ещё `id`, `model`, числа `usage`, а отказу ставит
  `limitsRefused: true` и отбрасывает его текст, как вердикт у `verdictOf`. `readProjectTranscripts` отдаёт `usage`
  рядом с `facts`: ответы Session-ов Project-а и их Subagent-ов за период. `TranscriptCache` держит список вместе с
  разбором файла.
- **Flight Recorder.** `TranscriptCompactor` оставляет те же числа (текст сообщений он держал и раньше: его читают факты);
  `readRunTranscripts` отдаёт `usage` — ответы Orchestrator-а и прочитанных Subagent-ов внутри Wave-ов Run-а.
  `TranscriptParses.responsesOf` держит список каждого файла и на живом Run-е берёт только новые строки. Run другого
  Vendor-а отдаёт пустой список: usage Codex — Ticket 06.
- **Чужие папки.** `src/main/usage/other-projects.ts`, `readOtherProjectsUsage({ root, since })`: все папки
  `<claudeHome>/projects`, кроме Session-ов этого Project-а (папка с именем корня или начинающаяся так — по первому
  `cwd`, который хранится только для таких папок); файл, записанный до `since`, не открывается; разбираются только
  строки ответов (и строки до первого `cwd`); наружу — время, модель, Session, Subagent и счётчики, без отметок, текста,
  имени папки и `cwd`. Файл или папку, которые нельзя прочитать (нет прав, файл пропал), проход пропускает, а ошибку с
  путём чужой папки никуда не передаёт; остальные папки считаются. Кэш свой, по одному на корень Project-а
  (`otherProjectsCache(root)`). `transcript-responses.ts` в «Где в коде» не назван: это общая часть трёх проходов, рядом
  с `other-projects.ts`. Для прохода `work-track/transcripts.ts` теперь экспортирует `listDir`, `statOf`, `inParallel`,
  `SESSION_FILE` и `AGENT_FILE`.
- **Test-ы.** Fixture `test/fixtures/limits-ledger/claude-home/` (без домашних путей) и `test/contract/limits-ledger-fixture.ts`;
  новые describe в `test/contract/work-track-transcripts.test.ts`, `test/contract/flight-recorder-transcripts.test.ts`
  и новый `test/contract/usage-other-projects.test.ts`. Каждый ищет `SECRET` (есть в каждой строке текста fixture-а) в
  выходе и не находит; другой Project, папка `-work-acme-shop-old` и февральский файл не доходят.
- **Сначала красный test.** До правки readers: `node scripts/vitest-electron.mjs` на трёх файлах — 8 test-ов упали
  (`usage` — `undefined`, `kept.message` без чисел), третий файл не загрузился (нет `other-projects`), exit 1.
  После — 46 test-ов, exit 0. `pnpm lint`, `pnpm typecheck` — exit 0; gate fast — exit 0, `[gate] green`.
- **Раунд 2 (review r1 REJECTED).** Исправлено: недоступный файл или папка ломали весь проход и выпускали путь чужой
  папки в ошибке; `compacted` доставался отказу Limits; 429 «not your usage limit» считался отказом; `cwd` хранился для
  всех чужих файлов. Новые test-ы (сначала красные: 4 упали — `EACCES` с путём, отметка у отказа, `syn-429` с
  `limitsRefused`, `/work/other/place` в кэше): недоступные файл и папка (на win32 пропущен — chmod там права на чтение
  не снимает), summary → отказ → ответ, 429, слияние копии ответа из файлов Session и Subagent-а, фильтр записей по
  периоду и по `since` в файле, новом по времени изменения. Семь mutant-ов этих правок (catch папки, оба фильтра,
  слияние, отметка, 429, `cwd`) — каждый валит свой test.
- **Windows verdict:** ждёт CI на head PR (Windows runner гоняет весь `pnpm test`).
