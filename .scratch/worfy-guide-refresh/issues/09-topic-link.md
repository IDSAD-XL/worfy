# 09 — Topic Link: Machines внизу rail, короткий обрыв, Acceptance и Schedules по связи

Type: task
Status: done 2026-12-15T19:41Z
PR: #3109
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `link`); находки `link-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `link` (`src/renderer/guide/topics/link/`) сверен с `link.md` на `9d967195`. С тех пор у страницы 12 commit-ов.

**Что Topic говорит неверно.**

- `link-S1`. Подпись схемы «Machines section — in the sidebar» и `step2` «The Machines section in the sidebar».
  «Machines» стоит внизу rail sidebar (`link.md:37`). На вкладке точка: янтарная, если у какой-то Machine
  «Certificate changed», иначе зелёная, если хоть одна онлайн (`link.md:141-142`).

**Чего в Topic-е нет (high).**

- `link-H1`. Короткий обрыв (меньше 10 s): окно продолжает с того же места, без перезагрузки. События нумеруются,
  последние 4 MiB хранятся, `link.continue`, epoch не меняется. Запись без ответа в момент обрыва меняет epoch и
  отвечает `<name> is unreachable` (`link.md:404-415`).

**Чего нет (med).**

- `link-M1`. Acceptance в окне Linked machine: очередь той Machine, Pass и Fail при Read only неактивны,
  `PC build: <build> (<name>)` (`link.md:320-327`). Schedules: только смотреть; создаются на своей Machine; при Full
  access можно Pause (`link.md:333-335`).
- `link-M2`. Results и Library показывают картинки той Machine через `results.file` (`link.md:343-347`).

## Что делаем

1. **Простой уровень.** Подпись и шаг 2 — по `link-S1`. Шаг 4 или summary — Acceptance и Schedules в окне Linked
   machine.
2. **Under the hood.** Короткий обрыв и epoch; картинки Results по связи.
3. **Scene** — подпись Machines. Flow — если меняется поток (`link.continue`).
4. **`topic.json`.** Источник `link.md` — sha базы PR-а.
5. Ссылки на будущие Topic-и `evidence-and-acceptance` и `schedules` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high` и `med` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/09: the Topic Link catches up with its page · - - · edc219349c9a0b2cac773e0e9aacafdc41855618
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `link`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names link · mac - · edc219349c9a0b2cac773e0e9aacafdc41855618
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · edc219349c9a0b2cac773e0e9aacafdc41855618
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 10 guide test files exit 0; `pnpm lint` exit 0; `pnpm typecheck` exit 0 · mac - · edc219349c9a0b2cac773e0e9aacafdc41855618
- [ ] (вручную) Снимки Topic-а Link: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Link.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/link/`

## Итог

Topic `link` (`src/renderer/guide/topics/link/`) сверен с `docs/features/link.md` на `475a8e55` — последний commit
страницы, он же в истории базы PR-а; `node scripts/guide-lag.mjs` больше не называет `link` (exit 0). Обе схемы
перенесены из `Scene.tsx` и `Flow.tsx` в новый `spec.ts` (`LINK_SCENE`, `LINK_FLOW`), как у `terminal/` и
`autopilot/`: так их геометрию читает проверка подписей. Общие файлы не тронуты, группы цветов прежние (`machine`, у
Project-а `project`).

- **Scene.** Подпись блока Machines — «at the foot of the rail» / «внизу rail». Новый шаг 5 (окно и доступ):
  Acceptance и Schedules в окне Linked machine. Шаг 2 называет место раздела и точку на вкладке.
- **Flow.** Новый блок «Kept events» на стороне Linked machine, над Link service. Три новые связи, каждая из
  страницы: service → kept events («its events»: события нумеруются и хранятся, `link.md:405`), RemoteCalls → kept
  events (`link.continue`: просит эта сторона, `link.md:406-407`, код — `src/main/link/remote-calls.ts:328`),
  kept events → RemoteCalls («missed events», `link.md:407`). Высота схемы 440 → 540.
- **Under the hood.** Два новых абзаца: короткий обрыв и epoch; картинки Results по `results.file` и сборка PC в
  Acceptance. В таблицу файлов добавлен `src/main/link/event-stream.ts`. В пределы — файл Result-а до 8 MB (low
  `link-L3`).

**Подписи стрелок.** Временный скрипт `test-results/gr09/check-labels.mjs` (gitignored) берёт `edgeShape` и `litParts`
из `scene/model.ts` и ширину подписи `6.2 × символы + 14`, высоту 19 (`LivingScene.tsx:55-56`, `:316`). Для каждого
шага и наведения на каждый блок, EN и RU, ни одна пара горящих подписей не пересекается, ни одна подпись не лежит на
блоке, ни одна кривая не проходит через чужой блок (exit 0). Первая раскладка Flow дала 4 пересечения
(«link.continue» и «missed events» при наведении на RemoteCalls и на Kept events); связь «missed events» теперь входит
в RemoteCalls сверху, и пересечений нет.

**Утверждения и их источники.** `l.md` = `docs/features/link.md` на `475a8e55`. Строки, которые PR не менял, сверены
на `9d967195` в worfy-guide 17; их источники на нынешней странице не изменились.

| Что на схеме или в тексте | Источник |
|---|---|
| Machines стоит внизу rail боковой панели (описание, подпись, шаг 2) | `l.md:37` |
| Точка на вкладке Machines, пока открыт другой раздел: янтарная при Certificate changed, иначе зелёная, если хоть одна онлайн | `l.md:141-143`, `src/renderer/machines/machines-dot.ts:19-23` |
| Шаг 5: Acceptance окна показывает очередь той Machine; при Read only Pass и Fail неактивны | `l.md:320-322` |
| Шаг 5: Schedules только смотреть, создаются и правятся на своей Machine; Full access даёт Pause | `l.md:333-338` |
| Описание сцены: тот же уровень решает, что окно может в Acceptance и Schedules | `l.md:321-322`, `:336-338` |
| Link service на M нумерует события и хранит последние 4 MiB (Flow, блок Kept events) | `l.md:404-405`, `src/main/link/event-stream.ts:26-29` |
| RemoteCalls просит продолжить (`link.continue`), пропущенные события приходят по порядку | `l.md:406-407`, `src/main/link/remote-calls.ts:328`, `src/main/link/event-stream.ts:35` |
| Обрыв меньше 10 секунд не перезагружает окно; M держит клиентов и подписки; epoch не меняется | `l.md:288-289`, `:404-407` |
| epoch — счётчик, смена которого перезагружает окно | `l.md:401-403` |
| epoch меняется: 10 секунд прошли, пропущенные события хранятся не все, worfy там перезапустился, сменился уровень | `l.md:407-409` |
| Запись без ответа при обрыве не повторяется, отвечает `<name> is unreachable`, epoch меняется | `l.md:413-415` |
| Results и Library окна на M показывают картинки M; `results.file` называет Result, не путь; M шлёт только его файл, и при Read only | `l.md:341-345` |
| `PC build: <build> (<name>)` на Mac, пока PC подключён, для пункта с другой платформой в `needs:` | `l.md:323-326` |
| Файл Result-а — не больше 8 MB | `l.md:440-441` |
| `remote-calls.ts` — вызовы к Linked machine и epoch; `event-stream.ts` — события на короткий обрыв | `l.md:459`, `:465` |

**Находки map.md.** `link-S1`, `link-H1`, `link-M1`, `link-M2` покрыты (выше). Из low взята `link-L3` (8 MB). Не
взяты `link-L1` (строка «Linked machine» в Health check) и `link-L2` (причина обрыва в журнале): low, необязательны, а
текст Under the hood и так 223 слова EN (ориентир — около 150). Ссылки на будущие Topic-и `evidence-and-acceptance` и `schedules` ставит
Ticket 23 (пункт 5 «Что делаем»).

**Test-ы.** Новых нет: у схем нет своего поведения (spec, решение 6). Все guide test-ы по имени —
`node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx test/unit/guide.test.tsx test/unit/guide-window.test.tsx test/unit/guide-scene.test.tsx test/unit/guide-scene-model.test.tsx test/unit/guide-scene-colours.test.tsx test/unit/guide-map.test.tsx test/unit/guide-lag.test.ts test/unit/guide-autopilot.test.tsx test/unit/guide-canvas.test.tsx`
— 10 файлов, 196 test-ов, exit 0. Mutant-ы: ключ `step5` в `ru.json` переименован — красный
`guide-content.test.tsx` «link: every string has its English and its Russian version»; `event-stream.ts` убран из
`topic.json` — красный «link: Under the hood describes exactly the files topic.json names». Оба возвращены, test
снова зелёный. `pnpm typecheck` и `pnpm lint` — exit 0. gate fast не запускался: по брифу он виснет на этом Mac.

Снимки (пункт «вручную») агент не делал (spec, решение 2).

Tokens автора: не известны агенту.
