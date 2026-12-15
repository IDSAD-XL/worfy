# 15 — Новый Topic Masking: плейсхолдеры вместо секретов и личных данных

Type: task
Status: done 2026-12-15T19:41Z
PR: #3117
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `sessions` («uncovered: masking»); находка `page-masking` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`masking.md` (130 строк) — Masking заменяет конфиденциальные значения текста, который worfy даёт агенту,
плейсхолдерами вроде `‹API_KEY_1›`. Модель (Claude Code или Codex) видит плейсхолдер, настоящее значение остаётся на
этой Machine, чат worfy показывает его человеку (`masking.md:3-6`). Topic `projects` упоминает Masking одной строкой.

Что на странице (строки на базовом commit-е):

- Что скрывается: категории и уровни Off, Secrets, Secrets + contacts, All personal (`masking.md:12`, `:30`);
  значение по умолчанию (`:38`); Mask и Detect only (`:41`).
- Где маскирует: каждый текст, который worfy даёт агенту (`masking.md:44`); что worfy оставляет как есть (`:50`);
  строка для модели в первом сообщении (`:54`).
- В поле ввода (`masking.md:58`), подсказки границ (`:67`), в чате (`:72`), на Linked machine (`:77`).
- Настройки: «Masking» в «Project settings…» — уровень, категории, слова Project-а (`masking.md:81`;
  `projects.md:480`).
- Чего Masking не покрывает (`masking.md:84`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/masking/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'masking', title: 'Masking', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Текст → Masking → плейсхолдер у модели, настоящее значение у человека. Шаги: уровни; поле ввода
   (щит, «Send as is»); чат и «As the model saw it»; настройки Project-а.
4. **Under the hood.** Таблица плейсхолдеров Session-а на Machine; Mask и Detect only; строка для модели; чего Masking
   не покрывает — честно, отдельным пунктом limits.
5. **Scene** — человек, поле ввода, Masking на Machine, модель видит плейсхолдер. **Flow** — путь текста через main.
   Цвета — существующие группы.
6. **`topic.json`.** Источник `masking.md` — sha базы PR-а; `files` — из раздела «Implementation» (`masking.md:111`).
7. Блок Map от Ticket-а 25 уже называет `masking`. Ссылки — только на Topic-и с origin/main (`sessions`, `projects`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `masking.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/15: the Topic Masking — placeholders instead of secrets and personal data · - - · 75509310a01642b00b0411c3dc27b3e10f1041d5
  - evidence: commit pass · worfy-guide-refresh/15: round 2 — boundary hints by their cause, a paste in the field, colour groups · - - · 9d682b4450acd2a0af328ac4eba913d6148dd5e6
- [ ] `topic.json` называет `masking.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `masking`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names masking · mac - · 75509310a01642b00b0411c3dc27b3e10f1041d5
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names masking · mac - · 9d682b4450acd2a0af328ac4eba913d6148dd5e6
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 75509310a01642b00b0411c3dc27b3e10f1041d5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 9d682b4450acd2a0af328ac4eba913d6148dd5e6
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · 75509310a01642b00b0411c3dc27b3e10f1041d5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · 9d682b4450acd2a0af328ac4eba913d6148dd5e6
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Masking: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Masking.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/masking/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `masking` в папке `src/renderer/guide/topics/masking/` по образцу `terminal/`: `topic.json`, `en.json`,
`ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`. Строка реестра `{ id: 'masking', title: 'Masking', keys: [...] }` стоит
в `GUIDE_TOPICS` последней перед `skeleton`. Ключи палитры — `placeholders`, `secrets`, `masked values`, `send as is`,
`detect only`; ни один не равен слову команды палитры (`src/renderer/palette/commands.ts`). `topic.json` сверен с
`docs/features/masking.md` на `a7cd12f5`: это последний commit страницы, и он же в базе PR-а. На origin/main страница с
тех пор не менялась. `node scripts/guide-lag.mjs` (exit 0) больше не называет `masking`. Ветка начата от ветки
Ticket-а 25 (PR #3103), потому что блок Map `masking` ставит он.

**Схемы.** Scene (`MASKING_SCENE`, 920×400) состоит из трёх колонок. Слева стоят сторона человека: поле ввода, Project
settings (ведёт в Topic `projects`) и чат (ведёт в `sessions`). В середине — эта Machine: другие отправители, Masking и
таблица placeholder-ов. Справа — Linked machine (ведёт в `link`), модель и «Read by the agent»: что агент читает сам,
мимо Masking. Шесть шагов проигрывателя: где маскирует, уровень, поле ввода, чат, Linked machine, чего Masking не
покрывает. Flow (`MASKING_FLOW`, 976×440) показывает путь текста через main: поле ввода ↔ `SessionMasker`, другие
отправители через `Session.send`, движок, Project settings, хранилище Masking, Transcript, Claude Code или Codex.
Новых групп цветов нет. Masking и текст Session-а — `agents`, как блок `masking` на Map. Таблица и хранилище — `machine`,
потому что значения не покидают Machine. Project settings и то, что агент читает сам (прежде всего файлы Project-а), —
`project`. Другие отправители — `harness`: первым в их заметке стоит Orchestrator, а `scene-colours.ts` отдаёт ему эту
группу («The Harness and the Orchestrator»). Autopilot (на других схемах `workflow`) и Card (`tools`) стоят в той же
заметке: блок один, и группа у него одна. Декоративных стрелок нет: у каждой связи есть подпись и путь данных.

Решено без владельца. Отдельного блока «человек» нет. Человек — это поле ввода (связь «your text») и чат («shows the
real values»): так схема говорит то же самое без блока, к которому не идёт ни одна связь. Обратная связь «Masking →
поле ввода» есть только во Flow («placeholders»). В Scene вместо неё заметка поля «a paste comes in as ‹API_KEY_1›».
Причина: две почти параллельные диагональные связи ставили подписи одну на другую. Заголовки блоков укорочены до 18
символов, чтобы помещаться в 160 единиц при 13 px: RU «Таблица значений», «Читает сам агент», «Claude Code, Codex».

**Пункты «Что происходит».** Все есть в Topic-е. Категории и уровни — шаг 2, limits. Значение по умолчанию — summary,
заметка Project settings во Flow. Mask и Detect only — шаг 2, UTH-текст. Где маскирует, что остаётся как есть, строка для
модели — шаг 1, UTH-текст. Поле ввода, подсказки границ, чат, Linked machine — шаги 3–5 и limits. Настройки — шаг 2.
Чего Masking не покрывает — шаг 6 и limits. Находка `page-masking` из map.md закрыта. `sessions-M3` (Masking в поле
ввода внутри Topic-а `sessions`) — Ticket-а 01, этот Topic её не трогает.

**Утверждения и их источники.** `m.md` = `docs/features/masking.md`, `p.md` = `docs/features/projects.md`,
`s.md` = `docs/features/sessions.md`, `t.md` = `docs/features/transcripts-and-usage.md`, все на origin/main.

| Что на схеме или в тексте | Источник |
|---|---|
| Summary: placeholder вроде ‹API_KEY_1›; модель видит placeholder, значение остаётся на Machine, чат показывает его | `m.md:3-5` |
| Summary, Flow «Secrets until you change it»: каждый Project идёт по Secrets, пока Masking не изменён | `m.md:38-39`, `p.md:484-486`, `src/main/projects/settings.ts:138-143` |
| Шаг 1, блок «Other senders», «masked all the same»: в Session-е Project-а текст из поля, от Orchestrator, Autopilot, Card, Linked machine; Claude Code и Codex | `m.md:44-46`, `:48` |
| Шаг 2: что скрывает каждый уровень — Off ничего; Secrets ключи, пароли, карты, IBAN, свои слова; Secrets + contacts ещё email, телефоны, IPv4-адреса и внутренние хосты; All personal ещё адреса, номера документов, даты рождения; переключатели; Detect only | `m.md:15-30`, `:41-42`, `:81-82`, `p.md:480-482` |
| Заметка поля «a paste comes in as ‹API_KEY_1›»; шаг 3: вставка маскируется до поля, напечатанный текст — при отправке | `m.md:58`, `s.md:367-368`, `src/main/agent/session.ts:503-508` |
| Шаг 3: щит на Send считает скрытые значения, меню — только для этого сообщения; Send as is, Always mask, Mask | `m.md:59-64`, `s.md:353-365` |
| Шаг 4: настоящие значения с пунктирным подчёркиванием, placeholder в tooltip; «As the model saw it»; после перезапуска | `m.md:72-74`, `t.md:85-91` |
| Шаг 5: окно Linked machine показывает placeholder-ы, у поля нет щита; сообщение оттуда маскируется | `m.md:77-79` |
| Шаг 6, блок «Read by the agent», связь «not masked»: файл, @файл, база данных, вывод команды | `m.md:86-87` |
| Заметка таблицы «one per Session, never leaves»; связь «keeps the value» | `m.md:97-99`, `src/shared/masking/placeholders.ts:1-3` |
| UTH-текст 1: одна точка для Claude Code и Codex; файл маскируется в копию, сам не переписывается; Session вне Project-а не маскируется; что остаётся как есть; ключ или номер карты в имени slash command маскируется всё равно | `m.md:44-52`, `src/main/agent/session/masking.ts:1-2` |
| UTH-текст 2: одно значение — один placeholder, повторный текст байт в байт, prompt cache; строка для модели | `m.md:54-56`, `:100-101`, `src/main/agent/session/masking.ts:48` |
| UTH-текст 3: лист проверки от 300 символов; без энтропии; таблица 0600 в папке 0700, только `local`-каналы | `m.md:61-62`, `:97-99`, `:107-108` |
| Flow: поле ↔ `SessionMasker` («paste, send», «placeholders»), другие отправители через `Session.send` | `s.md:350-352`, `src/main/agent/session/masking.ts:412`, `:490` |
| Flow: движок «formats and keywords, no entropy»; «level, mode» из Project settings | `m.md:90`, `:107`, `src/main/projects/settings.ts:165-169` |
| Flow: хранилище `masking/store.json, 0600`; Transcript получает значения по `local`-каналу | `p.md:488-490`, `src/main/masking/store.ts:1-3`, `src/shared/ipc/agent.ts:302-307` |
| Limits: что агент читает сам; изображения и Terminal; подсказка «Images are not checked» — только при приложенном изображении, «The agent reads @… itself» — только для файла через @ | `m.md:67-70`, `:86-89`, `src/renderer/session/composer/Masking.tsx:125-132` |
| Limits: детекторы могут пропустить; Identifiers выключены; имя в свободном тексте Masking не ищет, имя человека — только из своих слов или колонки имён дампа | `m.md:32-34`, `:90-92` |
| Limits: «Send as is» отдаёт значение, transcript агента его хранит; файл больше 4 MB не входит, с уведомлением | `m.md:93`, `:47-48` |

**Подписи схем.** Временный скрипт `test-results/gr15/check-labels.ts` (не в commit-е) берёт `edgeShape`, `litParts` и
`boxOf` из `src/renderer/guide/scene/model.ts`. Ширина подписи — 6,2 × символов + 14, высота 19 (`LivingScene.tsx:55-56`).
Для каждого шага, для наведения на каждый блок и для всех связей разом скрипт проверил обе схемы, EN и RU: горящие
подписи не перекрываются, подпись не заходит ни на один блок, блок лежит в viewBox. Результат — `problems: 0`, exit 0.
Кривые не проходят через чужие блоки: это проверено по точкам `d` из того же скрипта.

**Tokens.** Автор: около 150 тыс. токенов контекста (точного счётчика у агента нет).

### Раунд 2

Ревью раунда 1 (REJECTED) нашло две находки med и несколько low. Все исправлены, EN и RU.

- med, `limits[1]`: каждая подсказка границ названа только со своей причиной. «Images are not checked» показывается,
  когда приложено изображение. «The agent reads @… itself, without Masking» показывается для файла, который текст
  называет через @ (`m.md:67-70`, `Masking.tsx:125-132`).
- med, `fieldNote`: «a paste comes in as ‹API_KEY_1›». Шаг 3 добавляет: напечатанный текст маскируется при отправке
  (`m.md:58`, `src/main/agent/session.ts:503-508`).
- low, UTH-текст 1: ключ или номер карты в имени slash command маскируется всё равно (`m.md:51-52`).
- low, «every» убрано там, где у страницы есть границы. Шаг 1 говорит «в Session-е Project-а» (`m.md:48`). Заметка
  Masking — «on this Machine, before the model». Заметка SessionMasker во Flow — «messages, pastes, text files»
  (`m.md:46`, `:88`). UTH-текст 1 начинается с «Every message passes one point, Session.send». Это так и есть, а
  границы Masking названы в следующих предложениях.
- low, группы цветов. «Other senders» — `harness`, в Scene и во Flow, Orchestrator первый в заметке. «Read by the
  agent» — `project`. Абзац о цветах выше исправлен.
- low, `limits[2]`: Masking не ищет имя в свободном тексте; имя человека маскируется только из своих слов или из колонки
  имён дампа (`m.md:32-34`).
- low, шаг 2: что скрывает каждый уровень (`m.md:15-30`).

Подписи перепроверены тем же скриптом на новом тексте: каждый шаг, наведение на каждый блок, все связи разом, обе
схемы, EN и RU. Результат — `problems: 0`. Рамок (`frames`) на схемах Topic-а нет, поэтому линий рамок, на которые могла
бы лечь подпись, тоже нет. Guide test-ы по именам, `map-of-worfy-svg` и `palette-commands` — exit 0, 278 test-ов.
`pnpm lint` и `pnpm typecheck` — exit 0.
