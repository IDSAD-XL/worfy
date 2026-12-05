# 10 — Feature pages EN и RU (Sessions, Product Session, Epic frames), термины в глоссарии, статья Guide

Type: task
Status: done 2026-12-05T05:53Z
PR: #2647
Branch: worfy-agent-activity/10
Blocked by: 03, 04, 05, 06, 08
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Слова» (строка статуса, шаг, Context Map); «Решение»; «Решено
советником»; «Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Feature pages описывают Session view с chip-ом `busy`, Session Node с `Working…`, Subagent-ов без строки статуса и
  context meter без Context Map. Строка статуса описана только у Product Session (`docs/features/product-session.md`).
- В `CONTEXT.md` строка статуса упомянута только в определении Live summary; терминов «Status line» и «Context Map»
  нет.

## Что строить

1. `docs/features/sessions.md` и `docs/features/ru/sessions.md`: строка статуса у Session и Subagent-ов, шаги
   работающего Subagent-а в Session view, Context Map, Codex (что видно без разбивки и без шагов), Linked machine.
2. `docs/features/product-session.md` и ru: строка Product Session идёт из общего модуля, вид прежний.
3. `docs/features/epic-frames.md` и ru: строка статуса на карточке Ticket-а через Binding в любом режиме, двое
   работающих — «+1».
4. `CONTEXT.md`: термины Status line (строка статуса) и Context Map с определениями из «Слова» spec-а.
5. Статья Guide: строка статуса и Context Map в теме Sessions, EN и RU.
6. Страницы описывают то, что влито Ticket-ами 01–08, с путями кода в How it works.

## Где в коде

- `docs/features/sessions.md`, `docs/features/ru/sessions.md`
- `docs/features/product-session.md`, `docs/features/ru/product-session.md`
- `docs/features/epic-frames.md`, `docs/features/ru/epic-frames.md`
- `CONTEXT.md`
- `src/renderer/guide/topics/sessions/en.json`, `src/renderer/guide/topics/sessions/ru.json` — тема Guide Sessions

## Готово, когда

- [ ] Страницы EN и RU говорят одно и то же: строка статуса у Session, Subagent-а и на карточке Ticket-а, шаги
      Subagent-а, Context Map, Codex, Linked machine.
  - evidence: commit pass · worfy-agent-activity/10: the status line, the Subagent steps and the Context Map on the feature pages, in the glossary and the Guide · - - · eac6c7a58bb7752b26fe8151ec95c4fccae31d25
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 and `node scripts/feature-docs-lag.mjs` exit 0 (every path on the EN pages exists; RU headers readable) · mac - · eac6c7a58bb7752b26fe8151ec95c4fccae31d25
  - evidence: review pass · PR #2647 · - - · 4311e58bd0072c5bab74db3c6a541340528096d8
- [ ] `CONTEXT.md` определяет Status line и Context Map.
  - evidence: commit pass · worfy-agent-activity/10: the status line, the Subagent steps and the Context Map on the feature pages, in the glossary and the Guide · - - · eac6c7a58bb7752b26fe8151ec95c4fccae31d25
  - evidence: review pass · PR #2647 · - - · 4311e58bd0072c5bab74db3c6a541340528096d8
- [ ] Тема Guide Sessions на EN и RU называет строку статуса и Context Map.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 (sessions: every string has its English and its Russian version; 14 guide and feature-page test files, 262 tests) · mac - · eac6c7a58bb7752b26fe8151ec95c4fccae31d25
  - evidence: review pass · PR #2647 · - - · 4311e58bd0072c5bab74db3c6a541340528096d8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47466906009/job/145514361775 · ci - · 4311e58bd0072c5bab74db3c6a541340528096d8

## Итог

Ticket-ы 03–08 уже описали своё поведение на английских страницах (по ADR-0088 правится только английская). Этот
Ticket добавил то, чего не хватало, и перевод:

- **`docs/features/sessions.md`** — в How it works Session два пункта: строка статуса выводится из событий по одному
  (`statusTracker` в `agent-status.ts`), один таймер окна (`window-clock.ts`), модель не спрашивают; Context Map читает
  тот же ответ `getContextUsage({ detail: 'summary' })`, что и meter, части добавляет `contextBreakdownOf`, цвет
  привязан к части. В Implementation — строки таймера и Context Map, в Main tests — test-ы строки и Context Map. У
  Subagent-а — фраза о Codex: live-вызов, который запускает Subagent-а Codex, — обычная строка tool-а, без строки статуса
  и шагов (`Transcript.tsx`: шаги открывает только вызов `Agent`/`Task`, `AGENT_TOOLS`; live-события Codex не дают
  события `subagent`), и test-ы строки и шагов.
- **`docs/features/ru/sessions.md`** — переведены «Строка статуса» Session, «Context Map», «Строка статуса» и «Шаги»
  Subagent-а, фраза о Linked machine, пункты How it works, строки Implementation, поток данных store (списки шагов
  Subagent-ов вне 5000) и test-ы.
- **`docs/features/product-session.md` и ru** — строка Product Session — строка главного потока общего модуля, время по
  таймеру окна; своя у чата только форма времени (`4 s`, затем `1 m 15 s`, `AdvisorStatus.tsx`), у других строк —
  `· 1 min` (`stepTime` в `format.ts`); второй строки в чате нет, Node показывает ту же строку, что любой Session Node.
- **`docs/features/epic-frames.md` и ru** — абзац «The agent's status line on a Ticket», строки Implementation и test-ы.
- **`CONTEXT.md`** — термины Status line и Context Map (раздел Agents, после Live summary), определения из «Слова»
  spec-а.
- **Тема Guide Sessions, EN и RU** — второй и третий абзацы summary (строка статуса, шаги, карточка Ticket-а, Context
  Map), шаг 3 сцены, абзац Under the hood и предел store (100 событий на Subagent-а, не больше 20 списков).

Test-ы: нового test-а нет — Ticket меняет только документы и тексты Guide, а бриф запретил трогать файлы test-ов (их
правит параллельный Ticket 09). Прогнаны 14 файлов test-ов Guide и feature pages (262 test-а), `pnpm lint` (в нём
`check-feature-docs` и `check-cyrillic`), `pnpm typecheck` — exit 0. Пять mutant-ов, каждый красный: в ru.json нет
нового абзаца summary (`guide-content.test.tsx`, «every string has its English and its Russian version»); в en.json
лишняя строка limits (тот же test); путь `context-maps.ts` в `sessions.md` и `ticket-agent-lines.ts` в
`epic-frames.md` (`check-feature-docs.mjs` exit 1); испорченная шапка перевода `epic-frames.md`
(`feature-docs-lag.mjs` exit 1).

Решено по ходу, где Ticket молчит или расходится с кодом:

- **Карточка Ticket-а** подробно описана Ticket-ом 06 на `docs/features/workflow.md`, а не на `epic-frames.md`. На
  `epic-frames.md` (EN и RU) — короткий абзац со ссылкой туда. `docs/features/ru/workflow.md` вне «Где в коде» и не
  правился: перевод раздела «The agent's line on the card» там пока не сделан, русский читатель найдёт суть на
  `ru/epic-frames.md`.
- **Шапки переводов.** `ru/epic-frames.md` догнал английскую страницу целиком (правка Needs attention уже была
  переведена), поэтому шапка — `same-pr`. `ru/product-session.md` нёс `same-pr` с первой версии, хотя с тех пор отстал
  (нет Live summary и части шапки); по правилу README любая отдельная правка перевода ставит настоящий SHA — поставлен
  `b845a725`, commit первой версии, так отчёт об отставании показывает всё, что не переведено. Перевод «← Orchestrator»
  и строки Implementation внесён. `ru/sessions.md` отстаёт и в других разделах; шапка `4879eec7` оставлена.
- **Маскировка.** Spec говорит, что строка показывает только замаскированный текст, но `shownText` в
  `agent-status.ts` пока отдаёт текст как есть; страницы о маскировке строки не говорят.
- **`topic.json` темы Sessions** вне «Где в коде»: его `sources` (commit страницы, с которой сверена тема) не менялся,
  и `guide-lag` будет считать тему отстающей от `sessions.md`.

Не проверено: `pnpm test` целиком и `ci-ok` (пункт 4) — по брифу полный набор гонит CI; gate fast не запускался (Mac
занят eval-ом). Как тексты выглядят в приложении, не смотрелось: приложение не запускалось.
