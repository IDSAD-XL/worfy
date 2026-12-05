# 209 — `/worfy:to-spec` пишет таблицу Wave-ов, которую читает `/worfy:epic-wave`

Type: task
Status: done 2026-12-05T05:53Z
PR: #2653
Blocked by: None — can start immediately
Source: решение владельца 2026-11-09 (тема roadmap-worfy, разбор критика, «по всему да») —
[черновик worfy-harness-standalone](../../../docs/product/roadmap-worfy/drafts/worfy-harness-standalone.md), раздел «До
Epic-а: Ticket `worfy-polish`»; [критик](../../../docs/product/critic/worfy-harness-standalone-2026-11-09.md),
возражение 2; [spec Epic-а](../../worfy-harness-standalone/spec.md), история 10.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Черновик просит один Ticket `worfy-polish` до Epic-а worfy-harness-standalone (Harness без приложения worfy): оба
  skill-а планирования пишут то, что читает Wave. Первая половина уже в `main`: `/worfy:to-tickets` пишет секцию
  «done» по Profile-у (`harness/skills/to-tickets/SKILL.md:62`, PR #1871). Этот Ticket — вторая половина.
- Шаблон spec-а в `harness/skills/to-spec/SKILL.md` не знает Wave-ов: в нём нет ни раздела, ни слова «wave».
- `/worfy:epic-wave` на «run wave N of epic X» берёт Ticket-ы строки N таблицы плана из раздела Wave-ов spec-а
  (`harness/skills/epic-wave/step-1-preflight.md:140-141`). В spec-е, который написал `/worfy:to-spec`, такой таблицы
  нет, и команда Wave в новом Project-е не работает.
- Ticket 10 Epic-а worfy-harness-standalone (приёмка владельцем) ждёт этот Ticket.

## Что строить

1. Шаблон spec-а `/worfy:to-spec` получает раздел Wave-ов: таблица, в строке — номер Wave, номера Ticket-ов через
   запятую и пробел (`05, 06`) и почему так. Это та форма, которую читает `/worfy:epic-wave`.
2. Правило заполнения в тексте skill-а: Ticket-ы одной Wave не ждут друг друга (`Blocked by:`) и не делят файлы своего
   trail-а; Wave идут по порядку зависимостей. Если Ticket-ы ещё не нарезаны, таблица заполняется после
   `/worfy:to-tickets` — skill говорит это прямо.
3. Текст skill-а — на английском (Harness English-only, ADR-0074).

## Где в коде

- `harness/skills/to-spec/SKILL.md` — шаблон spec-а и правило таблицы Wave-ов.
- `harness/bin/tests/to-spec-waves.test.sh` — новый shell test текста skill-а.
- Только чтение: `harness/skills/epic-wave/step-1-preflight.md` — как Wave читает таблицу.

## Готово, когда

- [ ] Шаблон `/worfy:to-spec` содержит раздел Wave-ов с таблицей «Wave | Tickets | Why», номера Ticket-ов — через
  запятую и пробел. Shell test текста skill-а, красный до правки.
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0 (exit 1, 13 failed before the skill edit) · mac - · f2c3347dac49809d82a044ea75dc4cbe511193aa
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0, 34 checks (round 2: exit 1, 8 failed before the to-tickets and to-spec edit) · mac - · 6384f7559b04e26e9690afe026081ec8cf2527a3
  - evidence: review pass · PR #2653 · - - · 7afd4b2ba39721d28c29d40c4e684581d6c03cbc
- [ ] Текст skill-а называет правило Wave: Ticket-ы одной Wave не блокируют друг друга и не делят файлы trail-а.
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0 · mac - · f2c3347dac49809d82a044ea75dc4cbe511193aa
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0, 34 checks (to-spec rule and the to-tickets sentence) · mac - · 6384f7559b04e26e9690afe026081ec8cf2527a3
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0, 39 checks (round 3: exit 1, 5 failed before the spec-path edit) · mac - · ceba70d64fbc18d71a95db25f02eeef30f273160
  - evidence: review pass · PR #2653 · - - · 7afd4b2ba39721d28c29d40c4e684581d6c03cbc
- [ ] Форма строки таблицы совпадает с той, что читает `harness/skills/epic-wave/step-1-preflight.md` («row N of the plan
  table»): test сверяет оба текста.
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0 · mac - · f2c3347dac49809d82a044ea75dc4cbe511193aa
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts test/unit/wave-plan.test.ts` exit 0 (parseWavePlan reads the template table) · mac - · 6384f7559b04e26e9690afe026081ec8cf2527a3
  - evidence: review pass · PR #2653 · - - · 7afd4b2ba39721d28c29d40c4e684581d6c03cbc
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47473097268/job/145533598036 · ci - · 7afd4b2ba39721d28c29d40c4e684581d6c03cbc

## Итог

Шаблон spec-а `/worfy:to-spec` получил раздел `## Waves` перед «Further Notes»: таблица `| Wave | Tickets | Why |` и
две строки-примера (`| 1 | 01, 02 | … |`, `| 2 | 03 | … |`). Шаг 4 процесса skill-а говорит, как её заполнить:
номер Wave с 1; номера Ticket-ов так, как их пишут файлы, через запятую и пробел; Ticket-ы одной Wave не называют друг
друга в `Blocked by:` и не делят файлов trail-а; Wave идут по порядку зависимостей. Шаг 3 публикует spec после шага 4,
строка-пояснение шаблона просит заменить строки-примеры. Шаг прямо говорит, что `/worfy:epic-wave` на «run wave N of
epic X» берёт строку N этой таблицы.

Spec обычно пишется до нарезки Ticket-ов. Тогда раздел публикуется только со строкой заголовка и строкой-разделителем,
а таблицу заполняет `/worfy:to-tickets`: в шаге 5, сразу после локальных файлов Ticket-ов, он пишет строки `## Waves`
spec-а по их строкам `Blocked by:` (Wave Ticket-а — после Wave всех его блокеров, Ticket-ы одной Wave не блокируют
друг друга). Spec он ищет там, где его написал `to-spec`: `<tickets root>/<epic>/spec.md`, как в `bin/TICKETS.md`;
`bin/ticket root` печатает абсолютный tickets root, в Silent mode это папка Workflow. Поле Profile-а `tickets.spec` не
годится: оно печатается как записано, относительным путём. Trail-а у Ticket-ов `to-tickets` нет; на «run wave N»
preflight `epic-wave` запускает Ticket-ы с общим файлом один за другим (шаг 4 `to-spec` говорит это).

`harness/bin/tests/to-spec-waves.test.sh` до правки skill-а — exit 1 (13 проверок красные), после — exit 0. Он сверяет
оба текста: раздел, который называет preflight `epic-wave` («the waves section»), — это заголовок шаблона; пример списка
Ticket-ов из preflight (`05, 06, 07, 08`) и строки шаблона подходят под одну форму; оба текста говорят «joined by a
comma and a space». Раунд 2: проверки фразы `to-tickets`, шага 3, «header row only» и строки-пояснения — до правки
8 красных, после exit 0 (34). Раунд 3: путь spec-а через tickets root (и не через `--field tickets.spec`), совпадение
с `bin/TICKETS.md`, строка-разделитель, «one after the other» — до правки 5 красных, после exit 0 (39). Contract test в `harness-third-party-skills.test.ts` читает таблицу шаблона парсером
приложения `parseWavePlan` (`src/shared/workflow/wave-plan.ts`): Wave 1 — 01, 02; Wave 2 — 03.

Файлы вне «Где в коде» и зачем:
- `harness/skills/to-tickets/SKILL.md` — строка 62: заполнение таблицы `## Waves` после нарезки (решение review
  раунда 1, без неё таблица оставалась пустой).
- `harness/skills/THIRD_PARTY.md` — `to-spec` и `to-tickets` входят в копию skill-ов Matt Pocock; правки сверх upstream
  названы в списке правок и в таблице строк (`to-spec` 19, 21, 73-80; `to-tickets` 62).
- `test/contract/harness-third-party-skills.test.ts` — новые sha256 `to-spec/SKILL.md` и `to-tickets/SKILL.md` в
  `EDITED` (без них этот contract test красный на любой правке файла) и test таблицы шаблона через `parseWavePlan`.

Выбор там, где ticket молчит:
- Раздел стоит после «Out of Scope», перед «Further Notes»: Wave-ы нужны после нарезки, остальное spec-а — до неё.
- Правило — отдельный шаг 4 процесса, а не текст внутри шаблона: шаблон — то, что попадает в spec, правило — для
  того, кто его пишет. В шаблоне одна строка-пояснение со ссылкой на шаг 4.
- Колонки только три, как в Ticket-е; колонку `Blocked by` (её пишут spec-и этого репозитория) не добавлял: preflight
  её не читает.
- test читает `step-1-preflight.md` напрямую, не через `skill_text`: файл назван в Ticket-е, и временных файлов
  test не создаёт. Если фраза preflight уедет в другой файл, test красный и называет фразу.
