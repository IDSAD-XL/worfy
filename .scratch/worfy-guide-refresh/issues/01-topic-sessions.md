# 01 — Topic Sessions: Vendor, рестарт, тихий ход, инструменты сообщений, MCP и Claude memory

Type: task
Status: done 2026-12-15T19:41Z
PR: #3104
Branch: worfy-guide-refresh/01
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секции `sessions` и `projects-uncovered`; находки `sessions-*`, `page-mcp-servers`, `page-claude-memory`, `page-limits-ledger`, `page-project-panel` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `sessions` (`src/renderer/guide/topics/sessions/`) сверен с `sessions.md` на `7f869dfe`, с
`transcripts-and-usage.md` на `6fb2efec`, с `work-track.md` на `30e04050`. С тех пор у страниц 109, 35 и 2 commit-а.
Строки ниже — `docs/features/<page>:<line>` на базовом commit-е Epic-а.

**Что Topic говорит неверно.**

- `sessions-S1`. Summary: «one conversation with Claude Code»; схема: «one process per Session»; подписи «Limits:
  5-hour and 7-day windows» и «reports the Limits» — только про Claude Code. Теперь Session работает на одном Vendor-е,
  Claude Code или Codex (`sessions.md:3`, `:76-80`). Limits — секция на каждый Vendor (`transcripts-and-usage.md:326`).
- `sessions-S2`. Claude home — `~/.claude`. Теперь это ещё и папка из `CLAUDE_CONFIG_DIR` login shell-а: так читается
  второй аккаунт (`transcripts-and-usage.md:193-196`).
- `sessions-S3`. Under the hood: «worfy only reads the transcripts». Fork from here пишет копию транскрипта
  (`sessions.md:273`, `transcripts-and-usage.md:195-196`). Codex threads читаются из Codex, не из Claude home
  (`sessions.md:292`).
- `sessions-S4`. О выходе из worfy Topic молчит. Выход ждёт внешние вызовы Session-ов (`git push`, `gh pr merge`) до
  60 s, окна показывают «Quitting worfy» с «Quit now», процесс, не вышедший за 7.5 s, убивается (`sessions.md:30-33`).

**Чего в Topic-е нет (high).**

- `sessions-H1`. Vendor: «New session» открывает список «New session on», вход — в Settings → Vendors, бейдж Vendor-а
  на каждой Session (`sessions.md:76-80`, `:95-96`). Подробно — будущий Topic `vendors` (Ticket 11).
- `sessions-H2`. После рестарта: worfy записывает Session-ы с ходом или очередью в `live-sessions.json` и при старте
  продолжает их сам, со строкой `worfy: restarted at 14:05 (update), sent "continue"`. Если не может — чип
  «Interrupted by restart» и Continue (`sessions.md:35-40`, `:58`).
- `sessions-H3`. Тихий ход: после 10 минут без признаков жизни чип шапки — `busy · quiet N min`, с Interrupt и Restart;
  та же метка на lifeline Sequence (`sessions.md:146-147`).

**Чего нет (med).**

- `sessions-M1`. Инструменты сообщения: Copy и Fork from here под сообщением (`sessions.md:241-246`, `:273`); Copy на
  блоке кода (`:248`) и Run на блоке команды (`:255`); `/btw` — вопрос в сторону (`:171`); Draft (`:184`); Move to
  background (`:199-200`).
- `sessions-M2`. Comments on quotes: выделение в ответе агента, «Comment ⇧⌘M», лоток комментариев, комментарии к
  строкам diff в том же сообщении (`sessions.md:385-387`, `:428`).
- `sessions-M3`. Masking в поле ввода: вставка маскируется до поля, щит на Send, меню плейсхолдера с «Send as is»
  (`sessions.md:350-359`), лист проверки вставки от 300 символов (`:373`). Транскрипт показывает настоящие значения и
  переключатель «As the model saw it» (`transcripts-and-usage.md:85-88`). Подробно — будущий Topic `masking`
  (Ticket 15).
- `sessions-M4`. Шапка Session view: Week, переключатель `Transcript | Sequence` (`sessions.md:436-440`); чип
  «MCP n/m» под полем ввода и его popover (`mcp-servers.md:17`, `:40-48`).
- `sessions-M5`. Product Session — Session вида `product`, кнопка «Product Session» в разделе Sessions sidebar и
  команда «New Product Session» (`sessions.md:98-100`). Подробно — будущий Topic `product-session` (Ticket 16).

**Страницы без Topic-а, которые идут сюда.**

- `page-mcp-servers`. Чип «MCP n/m», статус, источник и число tools каждого сервера, Allow и «Allow all», рестарт
  Session-а с той же беседой (`mcp-servers.md:15-48`, `:61-64`).
- `page-claude-memory`. Settings → Claude memory: индекс `MEMORY.md` каждого репозитория против пределов 200 строк и
  25 000 символов, поиск, правка с проверкой конфликта, удаление в Trash (`claude-memory.md:11-27`, `:48-78`); тот же
  блок на вкладке Context панели Project-а.
- `page-limits-ledger`. Где видна оценка Limits: поле Week в шапке Session view, чип `≈3% · 91% cached` на карточке
  Ticket-а и Session Node, Limits by Epic в Work track (`limits-ledger.md:14-21`); потери кеша (`limits-ledger.md:53`).
  «Where the Limits went» — в Topic `run-history` (Ticket 20).
- `page-project-panel`. Проверить, что Topic называет вкладки Work, Context и Session (`project-panel.md:84`,
  `:209-211`), раздел Waiting (`:202-206`), меню «+» со Scheduled tasks и Pin a Card (`:79-80`), окно Linked machine
  (`:220-225`). Чего нет — добавить.

**Схема.** `sessions-SC`: на блоке процесса нет выбора Vendor (Claude Code | Codex); блок Limits — «Limits per
Vendor»; рядом с «Outside worfy» нужен источник Codex, только для чтения. На Flow то же: блок «Claude Code» и
читатель.

## Что делаем

1. **Простой уровень** (`en.json`, `ru.json`). Summary: Session — беседа с агентом одного Vendor-а. Шаги: Vendor и
   «New session on»; рестарт и тихий ход; инструменты сообщения и Comments on quotes; шапка Session view (Week, MCP
   n/m); короткий шаг Product Session; одна фраза-указатель на Masking в поле ввода. Объём — по функции (spec,
   «Решения владельца»).
2. **Under the hood.** `live-sessions.json` и правила продолжения после рестарта; порог тихого хода; выход с ожиданием
   60 s и 7.5 s; Claude home с `CLAUDE_CONFIG_DIR`; Fork пишет копию транскрипта; Codex threads из Codex; оценка
   Limits из токенов (Limits ledger) и потери кеша; MCP-серверы Session-а; Claude memory и её пределы.
3. **Scene и Flow** — по `sessions-SC`. Цвета — существующие группы `scene-colours.ts`: Vendor и процесс — `agents`,
   Limits — `machine`, как на Map.
4. **`topic.json`.** Источники: `sessions.md`, `transcripts-and-usage.md`, `work-track.md`, `mcp-servers.md`,
   `claude-memory.md`, `limits-ledger.md`, `project-panel.md` — у каждого sha базы PR-а. `files` — главные файлы
   новых частей (≤ 10, как сейчас).
5. **Ключи палитры** в `src/shared/guide/registry.ts` этот Ticket не меняет (палитру смотрит Ticket 23).
   `test/unit/guide-content.test.tsx:135-136` требует ключи `sequence`, `turn`, `work track` — они остаются.
6. Ссылки только на Topic-и, которые есть на origin/main (`projects`, `workflow`, `canvas` и т. д.). Ссылки на
   `vendors`, `masking`, `product-session`, `run-history` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med`, `scene` и `page` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/01: Topic Sessions covers Vendors, restart, quiet turns, message tools, MCP and Claude memory · - - · f9f0fed304521e8dc84b92378ebfa96606c9fc10
- [ ] `topic.json` называет все семь страниц с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `sessions`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no sessions line · mac - · f9f0fed304521e8dc84b92378ebfa96606c9fc10
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no sessions line · mac - · 2eba48cc1897392647a85bad7c9b73832ff1b58d
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · f9f0fed304521e8dc84b92378ebfa96606c9fc10
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 2eba48cc1897392647a85bad7c9b73832ff1b58d
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Sessions: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Sessions.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/sessions/`

## Итог

Topic `sessions` (`src/renderer/guide/topics/sessions/`) сверен со всеми семью страницами на базе PR-а (раунд 1 — `0ca05c7a`, после rebase раунда 2 — `541566f1`: эти
страницы между ними не менялись).
`Scene.tsx`: блок процесса теперь «Claude Code | Codex» (`vendor`, группа `agents`), Limits — «a section per Vendor»
(`machine`), рядом с «Outside worfy» новый блок «Codex threads» (`machine`, только чтение) со связью в Read-only
Session; шестой шаг проигрывателя — продолжение после рестарта; `viewBox` 976×586, 11 блоков, 13 связей, 6 шагов.
`Flow.tsx`: колонка «THE VENDOR'S AGENT», процесс «Claude Code | Codex», его связь в Claude home — «Claude
Code writes»; Claude home — с `CLAUDE_CONFIG_DIR`. История Codex thread на Flow не нарисована (раунд 2). Новых групп цветов нет, `scene-colours.ts`, `content.ts`, реестр и
палитра не тронуты (ключи `sequence`, `turn`, `work track` на месте). Ссылок на ещё не написанные Topic-и нет.
`topic.json`: семь страниц и `vendors.md` с sha `541566f1`, `files` — десять главных файлов новых частей (рестарт, тихий ход,
выход, Claude home, Fork, Codex threads, MCP, Claude memory, Limits ledger). Прежние файлы Transcript-а, Sequence и
Work track ушли из таблицы, их части текста остались.

Решено без владельца: Masking — одна фраза (щит, «Send as is», «As the model saw it»); лист проверки вставки от 300
символов оставлен Topic-у `masking` (Ticket 15). Product Session — одна фраза в summary, без своего блока на схеме
(Ticket 16). В схеме нет связи «Codex пишет свои threads» от блока процесса: она прошла бы сквозь Claude home; это
сказано в тексте Flow и в описании схемы. Факт «у Codex свой `codex app-server` на Session» взят из
`docs/features/vendors.md:225-226`; с раунда 2 эта страница — источник Topic-а (её собственный Topic — Ticket 11).

**Находки.** Покрыты все `stale`, `high`, `med`, `scene` и `page` этого Ticket-а: `sessions-S1`–`S4`, `H1`–`H3`,
`M1`–`M5`, `SC`, `page-mcp-servers`, `page-claude-memory`, `page-limits-ledger` (блок «Where the Limits went» —
Ticket 20), `page-project-panel` (вкладки были; добавлены Waiting, меню «+», окно Linked machine). Low
`sessions-L1`–`L3` не взяты: необязательны.

**Утверждения и их источники.** `s` = `docs/features/sessions.md`, `t` = `transcripts-and-usage.md`, `mcp` =
`mcp-servers.md`, `cm` = `claude-memory.md`, `ll` = `limits-ledger.md`, `pp` = `project-panel.md`, `wt` =
`work-track.md`, все на `0ca05c7a` (номера строк на `541566f1` те же). «UTH» — Under the hood. Строки, не изменённые с прежнего Topic-а (статус-строка,
Sequence, Context Map, hub Ask-ов), перепроверены по тем же страницам.

| Что на схеме или в тексте | Источник |
|---|---|
| Session — разговор с агентом одного Vendor-а, Claude Code или Codex (summary 1; `sessionNote`) | `s:3`, `s:76-77` |
| «New session on», вход в Settings → Vendors, badge Vendor-а (summary 1; шаг 1) | `s:95-96`, `s:437` |
| Product Session: вид `product`, только Claude Code, кнопка «Product Session» и команда «New Product Session» | `s:98-101` |
| Codex threads Project-а в истории, из Codex; изменённый за 10 минут — read-only Node с badge Codex (summary 1; шаг 4; блок `codexThreads`) | `s:292-299` |
| Процесс на Session у обоих Vendor-ов (`vendorNote`, `processNote`; UTH 1) | `s:656`, `docs/features/vendors.md:225-226` |
| Тихий ход: 10 минут, `busy · quiet N min`, Interrupt и Restart, сам не перезапускается (summary 2; UTH 4) | `s:146-161`, `src/shared/agent/quiet.ts:19` |
| Метка `quiet N min` на lifeline агента в Sequence (summary 6) | `t:57-58` |
| main смотрит раз в минуту, метка до минуты позже (limits) | `s:151-152`, `src/main/agent/session/quiet-signs.ts:24` |
| Рестарт: `live-sessions.json`, продолжение само, строка `worfy: restarted at 14:05 (update)…`, «Interrupted by restart» и Continue (summary 3; шаг 6; UTH 3) | `s:35-62`, `src/main/agent/live-sessions.ts:41` |
| Правила: вызов без результата, больше часа, дважды за час, прежний процесс; Run Autopilot-а сам (UTH 3; limits) | `s:41`, `s:47-55`, `s:700-704` |
| Выход: до 60 s, «Quitting worfy», «Quit now», kill через 7.5 s (UTH 3; limits) | `s:30-33`, `src/main/quit-grace.ts:44`, `src/main/agent/session/process.ts:17` |
| Copy и Fork from here под сообщением; Fork — только Claude Code Session worfy (summary 4) | `s:241-246`, `s:273-283` |
| Copy на блоке кода, Run на блоке команды в терминале под блоком (summary 4) | `s:248-258` |
| `/btw` (summary 4) | `s:171-177` |
| Draft (summary 4) | `s:184-185` |
| Move to background: 5 s, только Claude Code, команда идёт, turn не ждёт (summary 4) | `s:199-208` |
| Comments on quotes, «Comment ⇧⌘M», лоток, комментарии к строкам diff, одним сообщением (summary 5) | `s:385-387`, `s:399-403`, `s:425-430` |
| Masking: вставка маскируется до поля, щит на Send, «Send as is», «As the model saw it» (summary 5) | `s:350-360`, `t:85-89` |
| Шапка: badge, чип, Model, Effort, Permissions, Week; на Codex только токены (summary 6) | `s:436-445` |
| Чип «MCP n/m» под полем, popover: статус, источник, tools; Reconnect, Sign in, Turn off, Allow и «Allow all» на Claude Code; рестарт с тем же разговором (summary 7) | `mcp:17-30`, `mcp:44-49`, `mcp:54-72` |
| UTH 7: список Profile-а как policy tier; строки делает драйвер; Turn off — Restart, не `toggleMcpServer` | `s:679-681`, `mcp:205-216` |
| Project panel: Waiting, «+» со Scheduled tasks и Pin a Card, вкладки Work, Context, Session, Linked machine (summary 8) | `pp:79-84`, `pp:209-225`, `pp:202-207` |
| Claude memory: Settings и вкладка Context, 200 строк и 25 000 символов, поиск, Edit с проверкой, Delete в Trash (summary 9; UTH 8; limits) | `cm:15-29`, `cm:40-78`, `src/shared/claude-memory.ts:9-11` |
| Week, чип `≈3% · 91% cached`, Limits by Epic — оценки Limits ledger (summary 9; UTH 6) | `ll:14-21`, `t:364-377` |
| UTH 6: вес по ценам API, k = U / W, ничего не хранит, меньше 5 % — только токены, потери кеша, Codex — токены | `ll:3-6`, `ll:32-35`, `ll:53-66`, `ll:71-75`, `ll:110-125` |
| Limits по Vendor-ам: Claude Code 5 h и 7 d, Codex — окна его плана, пока вход есть (шаг 5; `limitsNote`; `barsNote`) | `t:326-333` |
| UTH 5: три источника Claude Code, Codex — опрос раз в 30 минут и уведомление, только в памяти | `t:387-415` |
| Claude home — `~/.claude` и `CLAUDE_CONFIG_DIR` login shell-а, второй аккаунт (шаг 2; `claudeHomeNote`; UTH 2) | `t:193-199` |
| Единственный транскрипт worfy — копия Fork from here, вне main process (UTH 2) | `t:195-196`, `s:279`, `src/main/vendors/claude/fork-copy.ts:4-8` |
| Codex: список каждые 30 s, старый ход — коротким `codex app-server` (UTH 2; описание Flow) | `s:294-296`, `t:78-79`, `src/shared/ipc/claude-home.ts:86` |
| Flow: отправка в процесс или в очередь во время хода; драйвер Vendor-а делает AgentEvent-ы | `s:764-768`, `s:192` |

Проверки: все десять guide test-файлов, `pnpm typecheck`, `pnpm lint` — exit 0; `node scripts/guide-lag.mjs` не
называет `sessions`. Мутанты: без перевода `codexNode` в `ru.json` и без `src/main/quit-grace.ts` в `topic.json` —
оба красные в `test/unit/guide-content.test.tsx`. Снимки — пункт «вручную», не сняты.

**Раунд 2** (ревью раунда 1 — REJECTED, одна находка med и три low).

- med: стрелка Flow «Codex thread history» шла от блока процесса Session, а историю читает отдельный короткий
  `codex app-server` (`t:78-79`, `docs/features/vendors.md:225-226`), и у read-only thread процесса Session нет.
  Стрелку убрал: отдельный блок-источник в колонке агента пересёк бы связи Claude home. Описание Flow говорит это
  словами, `readerNote` снова «reads from a cursor».
- low: `docs/features/vendors.md` добавлен в источники `topic.json`. Ветка перенесена на `origin/main` `541566f1`,
  sha всех восьми страниц — `541566f1`: семь страниц Ticket-а между `0ca05c7a` и `541566f1` не менялись.
- low: фраза о выходе из worfy убрана из summary. «Quitting worfy» и «Quit now» перенесены во второй абзац Under
  the hood, где уже стояли 60 s и 7.5 s.
- low: рамки подписей связей посчитаны временным скриптом для каждого шага и наведения на каждый блок, в EN и RU, по
  `edgeShape` (`src/renderer/guide/scene/model.ts`) и ширине 6.2 × символы + 14 (`LivingScene.tsx:55-56`).
  Перекрытий нет ни в новых схемах, ни в схемах раунда 1: центры «Codex thread history» и «new lines» стояли на
  80 единиц друг от друга по y.

Tokens автора: не известны агенту.
