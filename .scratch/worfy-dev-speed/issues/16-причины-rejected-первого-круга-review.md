# 16: Причины REJECTED первого круга review — разбор окна и правка самой частой

Type: task
Status: blocked 2026-12-13T02:13Z
Blocked reason: item 3: first-round REJECTED share in the 7 days after merge of #2907 (re-measure on or after 2026-12-20 with scripts/dev-speed.mjs --review-reasons)
Waits: agent
PR: #2907
Branch: worfy-dev-speed/16
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрика «Первый круг review REJECTED» (54.6 % по verdict-комментариям
ticket PR при цели ≤ 25 %; база 41 % — по verdict-файлам); [spec.md](../spec.md), «Цель и числа»; решения владельца
2026-11-29, 4 и 10

Кто: агент. Глубина review — `medium`.

## Что сделать

Ранний review и самопроверка implementer-а (Ticket 03) в окне Ticket-а 10 не опустили долю REJECTED первого круга:
54.6 % при цели ≤ 25 %. База 41 % считалась по verdict-файлам, замер — по verdict-комментариям Gate на PR
(`verdictComments`, `src/shared/flight-recorder/pr-facts.mjs`), так что часть роста может быть разницей источников.
Почему круг REJECTED, числа не говорят: текст находок скрипт не разбирает.

1. **Разбор.** `scripts/dev-speed.mjs --review-reasons` (или отдельный скрипт рядом): для каждого ticket PR окна с
   REJECTED в первом круге — линза и вид первой находки (по заголовкам verdict-комментария: test-ы, mutation, docs
   против кода, пути Windows, граница модулей, сам код); таблица «вид → число PR». Fixture и unit test — как у
   `test/unit/dev-speed.test.ts`; в выводе только числа, линзы и виды.
2. **Правка самой частой причины.** По таблице п. 1 — одна правка там, где находку можно поймать до PR: шаг
   самопроверки implementer-а (`implementer-self-check.md`), строка брифа (skill `epic-wave`) или правило reviewer-а
   (`harness/agents/reviewer.md`), если находка — расхождение правил, а не ошибка кода. Что выбрано и почему — в «Итог».
3. Оба источника в одной строке таблицы `dev-speed.mjs`: по verdict-комментариям и по verdict-файлам, если они есть в
   окне, — чтобы база и замер сравнивались по одному определению.

## Где в коде

- `scripts/dev-speed.mjs`, `test/unit/dev-speed.test.ts`, `test/fixtures/dev-speed/`
- `src/shared/flight-recorder/pr-facts.mjs` (только чтение `verdictComments`)
- `harness/skills/ship-ticket/implementer-self-check.md`, `harness/skills/epic-wave/SKILL.md`, `harness/agents/reviewer.md`

## Готово, когда

- [ ] `test/unit/dev-speed.test.ts` на fixture: виды находок п. 1 считаются и совпадают с ручным счётом fixture —
      `pnpm test -- test/unit/dev-speed.test.ts` exit 0; `node scripts/check-personal.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/dev-speed.test.ts` exit 0 (56 tests); `node scripts/check-personal.mjs` exit 0 · mac - · 2abc62180e1b801e6648b727722a67b55a3bee2a
  - evidence: review pass · PR #2907 · - - · 1d7a89cea685a4bc1a702000a60bad600ab9d35b
- [ ] Таблица п. 1 по окну Ticket-а 10 в «Итог» (запускает Orchestrator, только на чтение) и выбранная правка п. 2.
  - evidence: review pass · PR #2907 · - - · 1d7a89cea685a4bc1a702000a60bad600ab9d35b
- [ ] Через 7 дней после merge: доля REJECTED первого круга — число (цель ≤ 25 %).
  - evidence: review pass · PR #2907 · - - · 1d7a89cea685a4bc1a702000a60bad600ab9d35b
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49048542210/job/150875303938 · ci - · 1d7a89cea685a4bc1a702000a60bad600ab9d35b

## Итог

**Скрипт (2026-12-13, ветка `worfy-dev-speed/16`).**

- `scripts/dev-speed.mjs --review-reasons` — отдельный лёгкий режим: читает только merged PR окна (один вызов `gh`,
  тот же `pr list`, что и полный замер) и для каждого ticket PR, чей первый verdict Gate — REJECTED, считает вид первой
  находки и линзы комментария. Таблицы «вид → число PR» и «линза → число PR»; в выводе только числа, id видов и линз.
  `--json` — то же в JSON (`review`, `reviewFiles`, `reasons`).
- Первая находка — первый пункт группы Act on (или текст на строке `Act on:`), иначе первый пункт списка до группы
  Consider / Noted / Dismissed / Low, иначе текст самой строки REJECTED; текст после `Fix:` (лекарство) не читается.
  Вид — правило по ключевым словам, по порядку: `gate` (`REJECTED: gate 3`), `mutation` (mutant), `windows`, затем файл,
  который находка называет (Markdown или `docs/` → `docs`, файл test-а → `tests`), затем слова (нет test-а / test красный
  → `tests`; feature page, перевод, «Итог», README, Amendment → `docs`; граница модулей → `boundaries`); остальное —
  `code`, пустой текст — `unstated`. Это сортировка для выбора правки, а не суждение о каждой находке.
- Линзы: в большинстве комментариев две линзы («two lenses (correctness, tests)»), и какая из них дала первую находку,
  комментарий не говорит, поэтому PR считается по разу для каждой названной линзы; без названной линзы — `unnamed`.
- П. 3: `--verdicts <папка>` — verdict-файлы Orchestrator-а (`<PR>-r<круг>.md`); первый круг считается и по файлам
  `<PR>-r1.md` ticket PR окна. Строка таблицы полного замера теперь «First review round REJECTED (Ticket PRs: verdict
  comments; verdict files)», «сейчас» — `<доля> comments; <доля> files` или `files not given`.
- Красный test сначала: 15 новых test-ов до правки скрипта — exit 1, 15 failed | 34 passed (`rejectionReason is not a
  function`, `unknown argument: --review-reasons`, exit 2 на `--verdicts`); после — exit 0, 56 test-ов (позже добавлены
  случаи двух линз, линзы без имени, файла Ticket-а с не-латинским именем и «Итог»). Fixture: неделя 2026-11-08 … 11-14 в `gh.json` (13 PR: каждый
  вид, каждая линза, чужой REJECTED, поздний REJECTED, не ticket-ветка) и папка `test/fixtures/dev-speed/verdicts/`;
  счёт вручную — в шапке test-а. Мутанты (все красные): убрать ветку «файл test-а → tests»; считать verdict-файлы без
  фильтра ticket-ветки; не останавливаться на группе Consider; убрать заголовок раздела 4 самопроверки
  (`harness/bin/tests/agents-text.test.sh`).

**Таблица п. 1 по окну Ticket-а 10** (запустил implementer, только чтение; Orchestrator может повторить):
`node scripts/dev-speed.mjs --since 2026-11-30 --until 2026-12-07 --repo <owner/repo> --verdicts <папка verdict-файлов>
--review-reasons` из ветки `worfy-dev-speed/16` (2abc62180), exit 0, stderr пуст; один вызов `gh` на запуск. Окно —
2026-11-30T00:00Z … 2026-12-08T00:00Z.

- Первый круг REJECTED: по verdict-комментариям 54.6 % (101 из 185) — то же число, что в замере Ticket-а 10; по
  verdict-файлам 68.7 % (101 из 147; файл первого круга есть у 147 из 185 PR). Рост против базы 41 % — не разница
  источников: по тому же определению, что база (файлы), доля ещё выше.

| Вид первой находки | PR |
| --- | --- |
| code | 53 |
| docs | 21 |
| mutation | 14 |
| tests | 8 |
| windows | 5 |

| Линза (PR считается для каждой названной) | PR |
| --- | --- |
| correctness | 47 |
| unnamed | 43 |
| tests | 34 |
| documentation | 9 |
| spec | 9 |
| security | 3 |
| boundaries | 2 |

**Правка п. 2 — самопроверка implementer-а, раздел 4 «Scenarios against your own state».** Самый частый вид — `code`
(53 из 101): ошибка логики в сценарии, который не прошёл ни один test. Три раздела самопроверки Ticket-а 03 уже ловят
остальные виды (mutation и test-ы — 22, документы — 21, Windows — 5), а мутант не находит случай, который код вообще не
обрабатывает. По тексту находок `code` в verdict-файлах первого круга PR #2440 … #2730 (окно и его края; разобраны вручную) это
почти всегда состояние, которое живёт между вызовами и устаревает: Ticket,
открытый заново после Done (#2618), Run, продолженный после перезапуска (#2626), view, скрытый, а не размонтированный
(#2615), два Schedule в одну минуту (#2596), событие без поля `at` (#2619), вызов без предела времени (#2591), флаг,
который никогда не сбрасывается (#2670). Раздел 4 велит для каждого состояния диффа (не больше 5) пройти один такой
сценарий по коду, исправить то, что не держит, с test-ом, красным без правки, и отчитаться в `self_check.scenarios`.
Строка брифа `epic-wave` не выбрана: её никто не проверяет, а `self_check` reviewer читает. Правило reviewer-а не
выбрано: находки `code` — ошибки кода, а не расхождение правил.

Вне следа тикета, потому что форма отчёта и её проверка меняются вместе с разделом: `harness/agents/implementer.md`
(пример JSON: ключ `scenarios`), `harness/skills/ship-ticket/implementer-report.md` (описание `self_check`),
`harness/bin/tests/agents-text.test.sh` (четыре раздела, пять ключей, фразы раздела 4) и страница
`docs/features/skills-agents-and-hooks.md` (самопроверка в четыре шага).
