# Code story — worfy-ticket-path 07: Feature pages EN и RU (Workflow, Flight Recorder, Epic frames) и статья Guide

Kind: pr · Epic: worfy-ticket-path · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Ticket-ы 02, 04 и 05 описали `↺N`, `Rework ×N`, popover «путь» и ряд Stages в Run history только на английских
страницах. Нигде не было сказано, откуда reader берёт путь, как часто он читает GitHub и сколько вызовов тратит.
Сводка Epic-а (Ticket 06) не была описана совсем. Русские переводы Workflow и Flight Recorder отставали на 7 commit-ов
каждый, а тема Guide Workflow о пути Ticket-а молчала.

- Требование: [Что происходит](../issues/07-feature-pages-и-guide.md#что-происходит)

## 2. Workflow: как читается путь и сколько стоит GitHub

Code: `docs/features/workflow.md:525-542` · key lines: 526, 527, 528, 534, 536, 537, 540

```markdown
- **The path of a Ticket is computed, not stored.** worfy's reader of a Ticket's life collects the events of one Ticket
  from the sources of the [Flight Recorder](flight-recorder.md): its PRs and the CI runs of its branch from GitHub (at
  most 2 `gh` calls a Ticket), the marks file and the reflog of its branch for a Ticket without a PR, and the history of
  the `Status:` line of the Ticket's own file in git (2 `git log`). The same Stage spans as the Flight Recorder's turn
  them into the path, from the first event to Done or to now, not cut by the end of a run. A return is a move back to an
  earlier Stage: a `failure` mark on the head (a Gate verdict counts as the mark `review`) sends the Ticket back to
  Implementing, and a new commit sends it back to CI. GitHub gives the statuses of the head only, so a mark on an
  earlier head is lost after a push; then only the new commit is seen, and the return reads `new commit · reason
  unknown`. A bound set by a push, a merge or a fact from git is the time of that commit, hence `≈`. No model is called.
- **Reading and the GitHub quota.** The reader polls only the Tickets in work (`claimed` or `blocked`) of a Project
  that a Canvas or a board shows, every 5 minutes. A Ticket in Queued or in Done, and the Returns of an Epic, are read
  only when asked. The poll spends at most 30 `gh` calls an interval for all Projects together, and an interval begins
  5 minutes after the last at the earliest, so at most 360 calls in an hour: the quota is one per GitHub account, shared
  with the PR inbox and CI. Tickets read longest ago go first; the rest wait for the next interval. A read when asked
  is outside that budget and costs at most 2 calls a Ticket. Paths are kept in memory while worfy runs and nothing is
  written to disk ([ADR-0092](../adr/0092-run-history.md) holds: computed when opened). A Project over several
  repositories reads only the `Status:` history, and a Tickets root outside git only the current `Status:` line; the
  path says so.
```

- Что делает: два пункта How it works раздела Pipeline. Числа взяты из кода reader-а:
  `POLL_INTERVAL_MS = 5 * 60_000`, `POLL_GH_CALLS = 30`, `GH_CALLS_PER_TICKET = 2`
  (`src/main/flight-recorder/ticket-path-reader.ts:42-46`), Ticket в работе — `work` или `blocked`
  (`ticket-path-reader.ts:121`). Строки Implementation и Main tests ниже по странице называют модель, reader, каналы,
  счёт в окне и popover.
- Почему здесь: Ticket, пункт 1, требует описать на `workflow.md`, как читается путь и как часто; пункт 5 — пути кода в
  How it works.
- Без него: владелец не узнал бы из документации, почему путь Ticket-а в Done появляется не сразу и почему опрос не
  съедает квоту GitHub, общую с PR inbox.
- Требование: [Что строить](../issues/07-feature-pages-и-guide.md#что-строить), пункты 1 и 5
- Риски и пробелы test-ов: `check-feature-docs.mjs` проверяет только, что пути существуют; числа на странице с
  константами кода test не сверяет. Русский перевод тех же пунктов (`docs/features/ru/workflow.md`) test-ом на
  совпадение с английским не проверяется.

## 3. Epic frames: сводка возвратов Epic-а

Code: `docs/features/epic-frames.md:39-53` · key lines: 39, 41, 43, 44, 49, 50, 52

```markdown
**Returns of an Epic.** The action **Returns** in the header, right of «N sessions» and «Code story», opens a popover
`Returns · <epic>`: every move of the Epic's Tickets back to an earlier Stage, counted by the pair «from → to». The pair
seen most often comes first, for example `Agent review → Implementing ×14`, with a bar by its count and, under it, its
reasons with their counts (`Gate REJECTED 9 · check/windows 5`) and its Tickets (`05×2` for two returns of Ticket 05).
A line above says how many returns over how many Tickets. Returns seen only as a new commit are not in the pairs: they
are one line of their own, `New commit · reason unknown ×N`, with their pairs and Tickets. An Epic without returns says
`No Ticket of this Epic went back to an earlier Stage.` A Ticket whose path was not read, and a source that did not
answer, are listed under the summary. Red CI is not a return: its runs stay inside CI, in the
[path of a Ticket](workflow.md#pipeline).

The summary is read only when the popover opens, never polled: `Reading the paths of N Tickets…` shows until main
answers, and each opening asks again. Paths the reader already holds are taken as they are; the others are read with one
GitHub search for the PRs of every branch of the Epic, then the CI runs of each branch with a PR, and kept in memory.
For an Epic of 28 Tickets that is at most 29 `gh` calls when every Ticket has a PR, once. No model is called and
nothing is written. A window on a Linked machine with read access opens it the same way, from the Project's Machine.
```

- Что делает: описывает действие Returns в шапке Epic frame; тот же текст — в `docs/features/ru/epic-frames.md`. Подписи
  сверены с `src/renderer/canvas/actions/EpicReturns.tsx`: `order = 47` после «N sessions» (40) и «Code story» (45),
  строка `New commit · reason unknown` из `NEW_COMMIT_REASON`, «Reading the paths of N Tickets…», строка пустого Epic-а.
  Один поиск `gh pr list --search head:<epic>/` — `src/main/flight-recorder/github.ts:134`; 29 вызовов на 28 Ticket-ов —
  число из Итог-а Ticket-а 06.
- Почему здесь: Ticket называет `epic-frames.md` и его перевод в «Где в коде», пункт 3.
- Без него: сводка Epic-а осталась бы без описания: Ticket 06 страницы не менял.
- Требование: [Что строить](../issues/07-feature-pages-и-guide.md#что-строить), пункт 3
- Риски и пробелы test-ов: число 29 — из contract test-а и Итог-а Ticket-а 06, страница его не пересчитывает; при
  полной странице поиска вызовов больше (до 57).

## 4. Flight Recorder: Retries — не возвраты

Code: `docs/features/flight-recorder.md:67-69` · key lines: 67, 68

```markdown
- `Retries`: the attempts from `#2` on of agents, CI runs, gate runs and scripts. They count repeats of work, not moves
  of a Ticket back to an earlier Stage: those are the arcs of its row of Stages in the
  [detail panel](#the-detail-panel);
```

- Что делает: разводит два счёта, которые spec называл источником путаницы: `Retries` считает повторы работы агентов, CI
  и gate, а возвраты Stage — дуги ряда. В «Stages are computed» той же страницы добавлено, что `stagesOf` строит путь
  любого Ticket-а вне run-а, а ряд в Run history берётся из уже посчитанных span-ов.
- Почему здесь: spec, раздел «Проблема», говорит, что `Retries` и вкладка Rounds считают повторы, а не возвраты Stage;
  Ticket называет `flight-recorder.md` в «Где в коде».
- Без него: читатель принял бы `Retries 3` за три возврата.
- Требование: [Что строить](../issues/07-feature-pages-и-guide.md#что-строить), пункт 2
- Риски и пробелы test-ов: смысл фразы проверяет только ревью.

## 5. Тема Guide Workflow

Code: `src/renderer/guide/topics/workflow/en.json:103-103` · key lines: 103

```json
      "The path of each Ticket in work is read again every 5 minutes, at most 30 gh calls in 5 minutes and 360 in an hour for all Projects together: the GitHub quota is shared with the PR inbox and CI. A Ticket in Done and the Returns of an Epic are read only when opened."
```

- Что делает: строка limits темы Workflow; рядом в том же файле — второй абзац summary (путь Ticket-а, `↺N`,
  `Rework ×N`, popover, Returns) и абзац Under the hood. Те же три строки — в `ru.json`.
- Почему здесь: Ticket, пункт 4, называет `en.json` и `ru.json` темы Workflow.
- Без него: Guide не называл бы ни путь Ticket-а, ни `↺N`.
- Требование: [Готово, когда](../issues/07-feature-pages-и-guide.md#готово-когда), пункт 2
- Риски и пробелы test-ов: `test/unit/guide-content.test.tsx` проверяет, что у каждой строки есть английская и русская
  версия, но не их смысл. Таблица файлов Under the hood не менялась: `topic.json` вне «Где в коде», а test требует, чтобы
  таблица совпадала с его списком `files`.

## 6. Что сознательно не меняли

- `src/renderer/guide/topics/workflow/topic.json`: его `sources` не обновлены, поэтому `guide-lag.mjs` продолжит
  показывать тему отстающей от `workflow.md`.
- Порядок запуска reader-а при старте приложения (main fix PR #2662) страницы не описывают: они описывают поведение.

## 7. Как проверено

- 15 файлов test-ов Guide и feature pages (`guide-*.test.tsx`, `guide.test.tsx`, `check-feature-docs.test.ts`,
  `feature-docs-lag.test.ts`, `guide-lag.test.ts`, `feature-pages-line-ends.test.ts`, `feature-pages-in-build.test.ts`,
  `docs-remote-links.test.ts`) — 290 test-ов, exit 0.
- `pnpm lint` (в нём `check-feature-docs`), `pnpm typecheck` — exit 0. `node scripts/feature-docs-lag.mjs` — exit 0, и
  после commit-а в отчёте нет ни `ru/workflow.md`, ни `ru/flight-recorder.md`, ни `ru/epic-frames.md`; до правки первые
  два отставали на 7 commit-ов.
- Четыре mutant-а, каждый красный: нет абзаца summary в `ru.json` (`guide-content.test.tsx`); пути `useTicketReturn.ts`
  в `workflow.md` и `epic-return.ts` в `epic-frames.md` (`check-feature-docs.mjs` exit 1); испорченная шапка
  `ru/workflow.md` (`feature-docs-lag.mjs` exit 1).

## Проверить себя

1. Почему опрос путей не может съесть квоту GitHub, сколько бы Ticket-ов ни было в работе?
   - Ответ: опрос берёт не больше 30 вызовов `gh` за интервал на все Project-ы вместе, а интервал начинается не раньше
     чем через 5 минут после прошлого; остальные Ticket-ы ждут следующего интервала.
   - Строки: `docs/features/workflow.md:536`, `docs/features/workflow.md:537`
2. Почему у возврата бывает подпись «new commit · reason unknown», хотя ревью отказал явно?
   - Ответ: GitHub отдаёт статусы только head-а; после push-а отметка прежнего head-а пропадает из чтения, и виден только
     новый commit.
   - Строки: `docs/features/workflow.md:531`, `docs/features/workflow.md:532`
3. Чем `Retries` в заголовке Run history отличается от дуг ряда Stages?
   - Ответ: `Retries` считает повторы работы агентов, CI, gate и скриптов, а дуги — переходы Ticket-а назад на более
     раннюю Stage.
   - Строки: `docs/features/flight-recorder.md:67`, `docs/features/flight-recorder.md:68`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of worfy-ticket-path 07 (feature pages and the Guide describe the path of a Ticket), the r1 delta 5218d7d30..f3d693548, head f3d693548, narrow, lens EN/RU parity. Fixed: r1 item 1 — docs/features/ru/workflow.md:676 now says the old Linked machine is asked («…её спрашивают…»), as English «is asked» and src/renderer/push.ts:8-10 say. The low is fixed in both languages: «at most 29 `gh` calls when every Ticket has a PR» (epic-frames.md:52, ru/epic-frames.md:51). The Code story fragment matches epic-frames.md:49-53 word for word; «Итог» names both changes; the headers stay `same-pr`.
>
> Commands (reviewer, head f3d693548): check-feature-docs exit 0; feature-docs-lag exit 0 (workflow, flight-recorder, epic-frames not behind).
>
> Review depth: medium — ticket «Кто:» line (round 2: narrow, the r1 delta)
> Review tokens: 127274

Code: `docs/features/ru/workflow.md:676-676` · key lines: 676

```md
  её спрашивают, когда transcript меняется, и каждые 5 с для живой Session.
```

Code: `src/renderer/push.ts:8-10` · key lines: 8

```ts
// - A key main does not push — an older Linked machine has no such channel, the machine cannot be reached, the call
//   failed — is asked for by the channel's plain call, as before the push: at once, when its user says something changed
//   (changed), and, where it was polled then (polled), every UNPUSHED_MS or so (pollEvery) by one timer for every such key of the window. One
```
